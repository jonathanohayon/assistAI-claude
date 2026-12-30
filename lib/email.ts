// Envoi d'emails transactionnels via Resend, traduits FR/HE/EN.
//
// Config Railway :
//   RESEND_API_KEY  — clé API Resend (gratuit jusqu'à 3000 emails/mois)
//   EMAIL_FROM      — adresse d'expédition, ex "Tamara <noreply@aitamara.com>"
//                     Doit être un domaine vérifié dans Resend, sauf si on
//                     reste sur "onboarding@resend.dev" (sandbox limité à
//                     l'adresse propriétaire du compte Resend).
//
// Sans clé : on log le contenu de l'email dans la console (dev/test fallback)
// pour que le code de verification reste utilisable même sans setup complet.
// → NE PAS laisser cette fallback en prod sans clé : le user ne recevra
// jamais son code et sera bloqué au signup.
//
// Locale : chaque fonction prend une locale ('fr'|'he'|'en') et charge les
// strings via next-intl getTranslations namespace "Email.*". Pour les emails
// Hebrew, le HTML wrap inclut dir="rtl" pour aligner correctement.

import { getTranslations } from "next-intl/server";
import { Resend } from "resend";

import type { PlanFeatures } from "@/lib/plan-features";
import { getLocalizedPlan } from "@/lib/plan-i18n";
import type { OwnerMessage } from "@/lib/owner-message";
import type { UnconfirmedLine } from "@/lib/owner-recap/unconfirmed-lines";
import { renderOwnerRecapEmail } from "@/lib/owner-recap-email";
import { renderUsageWarningEmail, type WarningInput, type WarningKey } from "@/lib/usage-warnings";
import { renderContactCodeEmail } from "@/lib/contact-code-email";
import { ltrIsolate } from "@/lib/phone-utils";
import { TRIAL_END_COPY_VALUES } from "@/lib/trial-copy";
import { planCheckoutAllowed, planCheckoutMode } from "@/lib/plan-checkout-switch";
import { configuredEmailSender } from "@/lib/email-sender";
import { errorClassName } from "@/lib/connectors/release-failure";
import { greetingName } from "@/lib/email-greeting";
import type { OrderLine } from "@/lib/order-lines";
import { renderOrderConfirmationEmail, type OrderEmailKey } from "@/lib/order-email";
import { renderExpiredNumberEmail, type ExpiredNumberInput } from "@/lib/expired-number-email";
import { renderAgentAlertEmail, type AgentAlertEmailInput } from "@/lib/agent-alert-email";
import { renderRenewalReminderEmail, type ReminderInput, type ReminderKey } from "@/lib/renewal-reminder";
import { brandValues, senderForSite, siteBrand } from "@/lib/site-email";
import { accountBillingPath, accountHomePath } from "@/lib/site-paths";
import { siteBaseUrl, siteHost } from "@/lib/site-url";
import { supportContact, type SupportContact } from "@/lib/support-contact";
import { checkInboxLinks, checkInboxPath } from "@/lib/auth/check-inbox";
import { CODE_LENGTH, CODE_TTL_MINUTES } from "@/lib/verify-code";
import type { Site } from "@/lib/sites";

const FROM_DEFAULT = "Tamara <onboarding@resend.dev>";
const SUPPORTED_LOCALES = ["fr", "he", "en"] as const;
type EmailLocale = (typeof SUPPORTED_LOCALES)[number];

// Normalise une locale arbitraire en EmailLocale supportée (fallback fr).
// Cas d'usage : la valeur vient de users.locale (text) qui pourrait être
// "fr-FR", null, "de" (pas supporté), etc.
const normalizeLocale = (raw: string | null | undefined): EmailLocale => {
  if (!raw) return "fr";
  const short = raw.toLowerCase().split("-")[0];
  return (SUPPORTED_LOCALES as readonly string[]).includes(short)
    ? (short as EmailLocale)
    : "fr";
};

const dirFor = (locale: EmailLocale): "rtl" | "ltr" =>
  locale === "he" ? "rtl" : "ltr";

const dateLocaleFor = (locale: EmailLocale): string =>
  locale === "he" ? "he-IL" : locale === "en" ? "en-US" : "fr-FR";

let resendClient: Resend | null = null;
const getResend = (): Resend | null => {
  if (resendClient) return resendClient;
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  try {
    resendClient = new Resend(key);
  } catch (e) {
    // Clé malformée / SDK qui throw au constructeur → on log et on renvoie
    // null : chaque caller a déjà un fallback console (voir blocs `!client`).
    // The error class only, never its text or stack (supplier text).
    console.error("[email] Resend init failed:", errorClassName(e));
    return null;
  }
  return resendClient;
};

// SITE4: every account e-mail takes the ACCOUNT's site (users.site, passed by
// the caller from the user row): its links (lib/site-url.ts siteBaseUrl), its
// sender and its brand (lib/site-email.ts). Reception is byte-identical to
// before SITE4; a vox / leads e-mail without its own sender is refused.

/** A translator of one e-mail namespace (untyped keys, as before). */
type EmailT = {
  (key: string, vars?: Record<string, unknown>): string;
  markup(key: string, vars?: Record<string, unknown>): string;
};

/**
 * getTranslations for an account e-mail: every call gets the site's {brand}
 * value (lib/site-email.ts brandValues). Reception renders "Tamara", as before.
 */
async function emailT(locale: EmailLocale, namespace: string, site: Site): Promise<EmailT> {
  const t = (await getTranslations({ locale, namespace })) as unknown as EmailT;
  const brand = brandValues(site);
  const call = (key: string, vars?: Record<string, unknown>) => t(key, { ...vars, ...brand });
  return Object.assign(call, { markup: (key: string, vars?: Record<string, unknown>) => t.markup(key, { ...vars, ...brand }) });
}

/**
 * The sentence saying which address an account e-mail is for (`siteLine` of
 * the e-mail's own messages), as the lines to insert in the text and in the
 * html. LEADS only, whose product name is also reception's: the site's
 * configured host (lib/site-url.ts siteHost), never the request's. Both parts
 * are "" for the other sites, without a configured host, and in Hebrew, which
 * the leads site does not offer (he.json: an empty sentence, never read).
 */
function siteLine(t: EmailT, site: Site, locale: EmailLocale): { text: string; html: string } {
  const host = site === "leads" && locale !== "he" ? siteHost(site) : null;
  if (!host) return { text: "", html: "" };
  const line = t("siteLine", { host });
  return { text: `${line}\n\n`, html: `\n      <p style="font-size:14px;line-height:1.6;margin:24px 0;color:#555;">${line}</p>` };
}

/**
 * Whether the two trial e-mails may offer « Activer mon plan → » (VP, 07/12):
 * vox has no online payment at all (ALWAYS closed); reception / leads follow
 * PLAN_CHECKOUT with the dashboard's own rule (app/[locale]/dashboard/layout.tsx
 * planCheckoutOpen). A trial account is never an admin. Closed → the e-mail
 * says what the dashboard says (DashboardBilling.checkoutClosed) and shows no
 * button; open → byte-identical to before.
 */
export function trialEmailCheckoutOpen(site: Site, env: Record<string, string | undefined> = process.env): boolean {
  return site !== "vox" && planCheckoutAllowed(planCheckoutMode(env), false);
}

/**
 * The dashboard's closed-checkout sentence, for an e-mail: with a support
 * contact, DashboardBilling.checkoutClosed (« …Écrivez-nous pour activer votre
 * offre. »); without one, checkoutClosedNoContact (the « écrivez-nous » clause
 * dropped: never a contact-less "write to us").
 */
async function checkoutClosedLine(locale: EmailLocale, site: Site, contact: SupportContact | null): Promise<string> {
  return (await emailT(locale, "DashboardBilling", site))(contact ? "checkoutClosed" : "checkoutClosedNoContact");
}

/**
 * The trial e-mails' ONE support line (VP 07/12, T1): the WhatsApp link from
 * lib/support-contact.ts (the ONE builder; its label and greeting name the
 * site's product), placed only with the e-mail's one « écrivez-nous ».
 */
function supportLineText(c: SupportContact | null): string {
  return c ? `${c.label}\n${c.whatsappUrl}\n\n` : "";
}
function supportLineHtml(c: SupportContact | null): string {
  if (!c) return "";
  return `
      <p style="font-size:14px;line-height:1.6;margin:0 0 20px;">
        <a href="${c.whatsappUrl}" style="color:#be185d;font-weight:600;text-decoration:underline;">${c.label}</a>
      </p>`;
}

/** The result of a vox / leads e-mail refused for want of its own sender (nothing sent). */
const SITE_SENDER_REFUSED: SendResult = { ok: false, error: "site_sender_not_configured" };

export interface SendResult {
  ok: boolean;
  id?: string;
  error?: string;
  fallback?: "console_log";
}

// ──────────────────────────────────────────────────────────────────────
//   Verification code (CODE_LENGTH digits, valid CODE_TTL_MINUTES)
// ──────────────────────────────────────────────────────────────────────
export async function sendVerificationEmail(
  to: string,
  code: string,
  rawLocale: string | null | undefined,
  /** SITE4: the account's site (users.site). */
  site: Site,
): Promise<SendResult> {
  const locale = normalizeLocale(rawLocale);
  const t0 = await emailT(locale, "Email.verification", site);
  // The code's length and its validity are stated from lib/verify-code.ts.
  const codeVars = { digits: CODE_LENGTH, minutes: CODE_TTL_MINUTES };
  const t = (key: string, vars?: Record<string, unknown>) => t0(key, { ...codeVars, ...vars });
  const from = await senderForSite(site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "verification");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  const subject = t("subject", { code });
  const forSite = siteLine(t0, site, locale);
  // vox: the way back to the code page, for someone who closed it. The bare page: a link carries neither the address
  // nor the code (the page asks for both).
  // Not in the Hebrew e-mail yet: its sentence (he.json, a draft) waits for a native reader. That e-mail stays as it was.
  const pageUrl = site === "vox" && locale !== "he" ? `${siteBaseUrl(site)}${checkInboxPath(site, locale, "")}` : null;
  // The six digits inside their box on a 320 px screen. The space between them is letter-spacing: a copy gives the digits alone.
  const codeLook = pageUrl ? "font-size:38px;letter-spacing:0.3em" : "font-size:42px;letter-spacing:0.4em";
  const codePad = pageUrl ? "20px 12px" : "20px 24px";

  if (!client) {
    console.warn(
      `\n=================== EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:   ${to}` +
        `\nFrom: ${from}` +
        `\nCode: ${code}` +
        `\nSubject: ${subject}` +
        `\n==========================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const text =
    `${t("textIntro")}\n\n` +
    `${t("textCodeBlock")}\n\n` +
    `   ${code}\n\n` +
    forSite.text +
    (pageUrl ? `${t("pageClosed")} ${t("pageLink")}\n${pageUrl}\n\n` : "") +
    `${t("expiresLine")}\n\n` +
    `${t("ignoreLine")}\n\n` +
    t("signature");
  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
      <h1 style="font-size:22px;margin:0 0 16px;">${t("heading")}</h1>
      <p style="font-size:14px;line-height:1.6;margin:0 0 24px;color:#555;">
        ${t("intro")}
      </p>
      <div style="font-family:'SF Mono',Menlo,Monaco,monospace;${codeLook};font-weight:600;text-align:center;background:linear-gradient(135deg,#fef3c7,#fce7f3);padding:${codePad};border-radius:14px;color:#831843;">
        ${code}
      </div>${forSite.html}${pageUrl ? `
      <p style="font-size:14px;line-height:1.6;margin:24px 0 0;color:#555;">${t("pageClosed")} <a href="${pageUrl}" style="color:#1a1a1a;">${t("pageLink")}</a></p>` : ""}
      <p style="font-size:12px;line-height:1.6;margin:24px 0 0;color:#888;">
        ${t("expiresLine")}<br/>
        ${t("ignoreLine")}
      </p>
    </div>
  `;

  try {
    const res = await client.emails.send({
      from,
      to: [to],
      subject,
      text,
      html,
    });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Neutral sign-up: someone tried to sign up with an address that already
//   has a VERIFIED account (lib/verification-limits/signup.ts). No code, no
//   account: the owner is told to sign in, or reset the password (a
//   Google-only account: sign in with Google). At most one per address per
//   day (the caller's cap). The site's own sender and brand (SITE4).
// ──────────────────────────────────────────────────────────────────────
export async function sendSignupAttemptEmail(
  to: string,
  rawLocale: string | null | undefined,
  /** The account's site (users.site): its sender, brand and links. */
  site: Site,
  /** A Google-only account (no password): "sign in with Google". */
  googleOnly: boolean,
): Promise<SendResult> {
  const locale = normalizeLocale(rawLocale);
  const t = await emailT(locale, "Email.signupAttempt", site);
  const from = await senderForSite(site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "signup_attempt");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  const subject = t("subject");
  const base = siteBaseUrl(site);
  const links = checkInboxLinks(site, locale);
  const signInUrl = `${base}${links.signIn}`;
  const forgotUrl = `${base}${links.forgot}`;
  const body = googleOnly ? t("bodyGoogle") : t("body");
  const forSite = siteLine(t, site, locale);

  if (!client) {
    console.warn(
      `\n=================== EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:   ${to}` +
        `\nFrom: ${from}` +
        `\nSubject: ${subject}` +
        `\n==========================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const text =
    `${t("textIntro")}\n\n` +
    `${body}\n\n` +
    forSite.text +
    `${t("signInLabel")}\n${signInUrl}\n` +
    (googleOnly ? "" : `\n${t("forgotLabel")}\n${forgotUrl}\n`) +
    `\n${t("ignoreLine")}\n\n` +
    t("signature");
  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
      <h1 style="font-size:22px;margin:0 0 16px;">${t("heading")}</h1>
      <p style="font-size:14px;line-height:1.6;margin:0 0 24px;color:#555;">${body}</p>${forSite.html}
      <p style="margin:0 0 12px;"><a href="${signInUrl}" style="display:inline-block;background:#1a1a1a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-size:14px;font-weight:600;">${t("signInLabel")}</a></p>
      ${googleOnly ? "" : `<p style="font-size:13px;margin:0 0 24px;"><a href="${forgotUrl}" style="color:#1a1a1a;">${t("forgotLabel")}</a></p>`}
      <p style="font-size:12px;line-height:1.6;margin:0;color:#888;">${t("ignoreLine")}</p>
      <p style="font-size:12px;line-height:1.6;margin:16px 0 0;color:#888;">${t("signature")}</p>
    </div>
  `;

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   SITE7: password reset link (lib/password-reset/request.ts)
// ──────────────────────────────────────────────────────────────────────
// `link` is built by the caller on the ACCOUNT's site (passwordResetLink).
// It carries the token: the console fallback (no RESEND_API_KEY) never
// prints it, and nothing here logs it.
export async function sendPasswordResetEmail(
  to: string,
  link: string,
  rawLocale: string | null | undefined,
  /** The account's site (users.site): its sender and brand. */
  site: Site,
): Promise<SendResult> {
  const locale = normalizeLocale(rawLocale);
  const t = await emailT(locale, "Email.passwordReset", site);
  const from = await senderForSite(site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "password_reset");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  const subject = t("subject");
  const forSite = siteLine(t, site, locale);

  if (!client) {
    console.warn(
      `\n=================== EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:   ${to}` +
        `\nFrom: ${from}` +
        `\nSubject: ${subject}` +
        `\n(password reset link not printed)` +
        `\n==========================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const text =
    `${t("textIntro")}\n\n` +
    `${t("intro")}\n\n` +
    forSite.text +
    `${link}\n\n` +
    `${t("expiresLine")}\n` +
    `${t("ignoreLine")}\n\n` +
    t("signature");
  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
      <h1 style="font-size:22px;margin:0 0 16px;">${t("heading")}</h1>
      <p style="font-size:14px;line-height:1.6;margin:0 0 24px;color:#555;">${t("intro")}</p>${forSite.html}
      <p style="margin:0 0 24px;"><a href="${link}" style="display:inline-block;background:#1a1a1a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-size:14px;font-weight:600;">${t("button")}</a></p>
      <p style="font-size:12px;line-height:1.6;margin:0;color:#888;">
        ${t("expiresLine")}<br/>
        ${t("ignoreLine")}
      </p>
      <p style="font-size:12px;line-height:1.6;margin:16px 0 0;color:#888;">${t("signature")}</p>
    </div>
  `;

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Trial warning (H-2 avant expiration)
// ──────────────────────────────────────────────────────────────────────
export async function sendTrialWarningEmail(
  to: string,
  opts: {
    phoneNumber?: string | null;
    minutesLeft: number;
    locale?: string | null;
    /** The real whole days left (0 = ends today), lib/trial-end-email.ts trialWarningDays. Default: the configured warning lead. */
    warningDays?: number;
    /** SITE4: the account's site (users.site). */
    site: Site;
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.trialWarning", opts.site);
  const from = await senderForSite(opts.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "trial_warning");
  if (!from) return SITE_SENDER_REFUSED;
  const billingUrl = `${siteBaseUrl(opts.site)}${accountBillingPath(opts.site, locale)}`;
  const client = getResend();
  const minutes = Math.max(1, opts.minutesLeft);
  const copy = { ...TRIAL_END_COPY_VALUES, warningDays: opts.warningDays ?? TRIAL_END_COPY_VALUES.warningDays };
  // Sent 2 days before the trial ends (2026-11: the account is then PAUSED,
  // not deleted). The copy (Email.trialWarning) is updated in messages/*.
  const subject = t("subjectHours", copy);
  // Messages with <strong> are rich text: plain t() throws FORMATTING_ERROR
  // as soon as values are passed (seen in prod on warningBoxHtml), so every
  // HTML message goes through t.markup with explicit tag renderers.
  const tags = {
    strong: (chunks: string) => `<strong>${chunks}</strong>`,
    em: (chunks: string) => `<em>${chunks}</em>`,
  };

  // VP 07/12: a vox agent's number is NOT kept after the pause (it is
  // released then: lib/connectors/trial-end-number.ts), so vox never says
  // « conservé N jours »; reception is unchanged.
  const voxNumberLine = opts.site === "vox" ? t("numberReleasedWarning") : null;
  const phoneLineText =
    voxNumberLine ??
    (opts.phoneNumber
      ? t("phoneLineWithPhone", { ...copy, phone: ltrIsolate(opts.phoneNumber) })
      : t("phoneLineGeneric", copy));
  const phoneSpecificHtml = opts.phoneNumber
    ? t.markup("phoneSpecific", { ...tags, phone: ltrIsolate(opts.phoneNumber) })
    : t("phoneGeneric");
  const warningBox = voxNumberLine ?? t.markup("warningBoxHtml", { ...tags, ...copy, phoneLine: phoneSpecificHtml });
  // VP 07/12: checkout closed → the dashboard's sentence, no « Activer mon plan → ».
  const contact = supportContact(opts.site, locale);
  const closedLine = trialEmailCheckoutOpen(opts.site) ? null : await checkoutClosedLine(locale, opts.site, contact);
  // The support line goes with the closed sentence's « écrivez-nous » (open: none, byte-identical).
  const support = closedLine ? contact : null;

  if (!client) {
    console.warn(
      `\n=================== TRIAL WARNING EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:   ${to}` +
        `\nFrom: ${from}` +
        `\nMin:  ${minutes}` +
        `\n========================================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const text =
    `${t("introText", copy)}\n\n` +
    `${t("textBullet", copy)}\n` +
    `  • ${closedLine ?? t("actionLineText")}\n` +
    `  • ${phoneLineText}\n\n` +
    // Closed: no « réactiver… depuis votre tableau de bord » footer; the
    // closed sentence above is the e-mail's ONE « écrivez-nous » (VP 07/12).
    (closedLine ? supportLineText(support) : `${billingUrl}\n\n${t("footerText")}\n\n`) +
    t("signature");

  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
      <h1 style="font-size:22px;margin:0 0 12px;">${t("heading")}</h1>
      <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#555;">
        ${t.markup("introHtml", { ...tags, ...copy })}
      </p>
      <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:16px 18px;font-size:13px;line-height:1.6;color:#9a3412;margin:0 0 20px;">
        ${warningBox}
      </div>
      <p style="font-size:14px;line-height:1.6;margin:0 0 20px;color:#555;">
        ${closedLine ?? t("actionLineHtml")}
      </p>${closedLine ? supportLineHtml(support) : `
      <p style="margin:0 0 24px;">
        <a href="${billingUrl}" style="display:inline-block;background:linear-gradient(135deg,#be185d,#db2777);color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 18px;border-radius:999px;">
          ${t("ctaButton")}
        </a>
      </p>
      <p style="font-size:12px;line-height:1.6;margin:24px 0 0;color:#888;">
        ${t("footerHtml")}
      </p>`}
    </div>
  `;

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Trial ended: the account is PAUSED, not deleted (the template key and
//   the function name are historical)
// ──────────────────────────────────────────────────────────────────────
type TrialPausedOpts = {
  phoneNumber?: string | null;
  locale?: string | null;
  /** SITE4: the account's site (users.site). */
  site: Site;
  /** VP 04/12: its connector number was released at the pause (lib/connectors/trial-end-number.ts numberReleasedAtPause). */
  numberReleasedAtPause?: boolean;
};

/**
 * The paused e-mail's subject, text and html. VP 04/12: when the account's
 * agent number WAS released at the pause, the line "numberReleasedLine"
 * (absent otherwise); with no other number left it replaces the generic
 * "your number is kept N days" (which would no longer be true).
 */
export async function trialPausedEmailContent(opts: TrialPausedOpts): Promise<{ subject: string; text: string; html: string }> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.trialDeleted", opts.site);
  // numberReleasedLine (VP 07/12): « …libéré à la fin de l'essai. Écrivez-nous pour poursuivre. »
  // The "nouveau numéro… quand vous activerez" wording returns with PLAN_CHECKOUT
  // (listed in the activate guard's CHECKOUT-ONLY NOTES, scripts/tests/vox-help.test.ts).
  // VP 07/12: checkout closed → the dashboard's sentence, no « Activer mon plan → ».
  const contact = supportContact(opts.site, locale);
  const closedLine = trialEmailCheckoutOpen(opts.site) ? null : await checkoutClosedLine(locale, opts.site, contact);
  // ONE « écrivez-nous » per e-mail (VP 07/12): with checkout closed, the
  // closed sentence carries it, so the released line is its fact alone
  // (numberReleasedFact); open, numberReleasedLine carries it, only with a
  // support contact (none → the fact alone: never a contact-less "write to us").
  const released = opts.numberReleasedAtPause === true;
  const numberLine = released ? t(closedLine || !contact ? "numberReleasedFact" : "numberReleasedLine") : null;
  // The ONE support line, with that « écrivez-nous » (open and not released: none, byte-identical).
  const support = closedLine || released ? contact : null;
  const billingUrl = `${siteBaseUrl(opts.site)}${accountBillingPath(opts.site, locale)}`;
  const subject = t("subject");
  // VP 07/12: vox never says « votre numéro est conservé N jours » (its agent
  // number is released at the pause): the released line, else the settings
  // line alone. Reception unchanged.
  const vox = opts.site === "vox";
  const phoneLine = vox
    ? (numberLine ?? t("settingsKeptLine"))
    : opts.phoneNumber
      ? t("phoneLineWithPhone", { ...TRIAL_END_COPY_VALUES, phone: ltrIsolate(opts.phoneNumber) })
      : (numberLine ?? t("phoneLineGeneric", TRIAL_END_COPY_VALUES));
  const extraLine = !vox && opts.phoneNumber ? numberLine : null;
  // Closed: the footer drops « Vous pouvez la réactiver à tout moment » (footerClosed).
  const footer = closedLine ? t("footerClosed") : t("footer");
  const text =
    `${t("introText")}\n\n` +
    `${phoneLine}\n\n` +
    (extraLine ? `${extraLine}\n\n` : "") +
    (closedLine ? `${closedLine}\n\n` : `${t("actionLine")}\n` + `${billingUrl}\n\n`) +
    supportLineText(support) +
    `${footer}\n\n` +
    t("signature");
  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
      <h1 style="font-size:22px;margin:0 0 12px;">${t("heading")}</h1>
      <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#555;">
        ${t.markup("introHtml", { strong: (chunks: string) => `<strong>${chunks}</strong>` })}
      </p>
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:12px;padding:14px 18px;font-size:13px;line-height:1.6;color:#4b5563;margin:0 0 20px;">
        ${phoneLine}
      </div>${extraLine ? `
      <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#555;">
        ${extraLine}
      </p>` : ""}
      <p style="font-size:14px;line-height:1.6;margin:0 0 20px;color:#555;">
        ${closedLine ?? t("actionLine")}
      </p>${closedLine ? "" : `
      <p style="margin:0 0 24px;">
        <a href="${billingUrl}" style="display:inline-block;background:linear-gradient(135deg,#be185d,#db2777);color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 18px;border-radius:999px;">
          ${t("ctaButton")}
        </a>
      </p>`}${supportLineHtml(support)}
      <p style="font-size:12px;line-height:1.6;margin:24px 0 0;color:#888;">
        ${footer}
      </p>
    </div>
  `;
  return { subject, text, html };
}

export async function sendTrialDeletedEmail(to: string, opts: TrialPausedOpts): Promise<SendResult> {
  const from = await senderForSite(opts.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "trial_paused");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  if (!client) {
    console.warn(
      `\n=================== TRIAL DELETED EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:   ${to}` +
        `\nFrom: ${from}` +
        `\n========================================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }
  const { subject, text, html } = await trialPausedEmailContent(opts);
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Welcome (post-provision Twilio)
// ──────────────────────────────────────────────────────────────────────
export async function sendWelcomeEmail(
  to: string,
  opts: {
    /** The person's own name; never the business name (lib/email-greeting.ts). */
    personName?: string | null;
    phoneNumber: string;
    planKey: string;
    features: PlanFeatures;
    trialEndsAt?: Date | null;
    /** Locale du destinataire — fallback fr si absent. */
    locale?: string | null;
    /** SITE4: the account's site (users.site). */
    site: Site;
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.welcome", opts.site);
  const from = await senderForSite(opts.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "welcome");
  if (!from) return SITE_SENDER_REFUSED;
  const dashboardUrl = `${siteBaseUrl(opts.site)}${accountHomePath(opts.site, locale)}`;
  const client = getResend();

  const plan = getLocalizedPlan(locale, opts.planKey);
  const planLabel = plan.name;
  const firstName = greetingName({ personName: opts.personName });
  const helloText = firstName
    ? t("introTextWithName", { name: firstName })
    : t("introTextNoName");
  // The greeting stands alone ("Bonjour,") and the Tamara sentence starts on
  // its own line, so it never reads as if the customer were called Tamara.
  const helloHtml = `${helloText}<br/>${t("introHtmlBody")}`;

  const trialLine = opts.trialEndsAt
    ? t("trialLineWithDate", {
        date: opts.trialEndsAt.toLocaleString(dateLocaleFor(locale), {
          weekday: "long",
          day: "numeric",
          month: "long",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Europe/Paris",
        }),
      })
    : t("trialLineActive");

  // Reco conditionnelles : on n'affiche que ce qui matche le plan + la
  // matrice features. Si l'admin a coupé calendar pour ce plan, on n'en
  // parle pas (l'agent ne peut pas réserver de toute façon).
  const recos: Array<{ title: string; body: string; href?: string }> = [];

  recos.push({
    title: t("reco1Title"),
    body: t("reco1Body", { phone: ltrIsolate(opts.phoneNumber) }),
  });

  let n = 2;
  if (opts.features.calendar) {
    recos.push({
      title: t("recoCalendarTitle", { n: n++ }),
      body: t("recoCalendarBody"),
      href: dashboardUrl,
    });
  }
  if (opts.features.crm) {
    recos.push({
      title: t("recoCrmTitle", { n: n++ }),
      body: t("recoCrmBody"),
    });
  }
  if (opts.features.whatsapp_recap) {
    recos.push({
      title: t("recoWhatsappTitle", { n: n++ }),
      body: t("recoWhatsappBody"),
      href: dashboardUrl,
    });
  }
  recos.push({
    title: t("recoPersonaTitle", { n: n++ }),
    body: t("recoPersonaBody"),
    href: dashboardUrl,
  });

  const subject = t("subject", { phone: ltrIsolate(opts.phoneNumber) });
  const text =
    `${helloText}\n\n` +
    `${t("introTextBody")}\n\n` +
    `   ${ltrIsolate(opts.phoneNumber)}\n\n` +
    `${t("activePlanTextLabel")} ${planLabel}\n` +
    `${trialLine}\n\n` +
    `${t("todoHeadingText")}\n\n` +
    recos
      .map((r) => `${r.title}\n${r.body}${r.href ? `\n→ ${r.href}` : ""}`)
      .join("\n\n") +
    `\n\n${t("footerText")}\n\n${t("signature")}`;

  if (!client) {
    console.warn(
      `\n=================== WELCOME EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:    ${to}` +
        `\nFrom:  ${from}` +
        `\nPhone: ${ltrIsolate(opts.phoneNumber)}` +
        `\nPlan:  ${planLabel}` +
        `\n==================================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const recoHtml = recos
    .map(
      (r) => `
        <div style="margin:0 0 18px;">
          <div style="font-weight:600;font-size:14px;color:#111827;margin:0 0 4px;">${r.title}</div>
          <div style="font-size:13px;line-height:1.6;color:#4b5563;">${r.body}</div>
          ${
            r.href
              ? `<div style="margin-top:6px;"><a href="${r.href}" style="font-size:12px;color:#7c3aed;text-decoration:none;">${r.href.replace(/^https?:\/\//, "")} →</a></div>`
              : ""
          }
        </div>`,
    )
    .join("");

  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:540px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
      <h1 style="font-size:22px;margin:0 0 8px;">${t("heading")}</h1>
      <p style="font-size:14px;line-height:1.6;margin:0 0 18px;color:#555;">
        ${helloHtml}
      </p>
      <div style="background:linear-gradient(135deg,#be185d,#db2777);color:#fff;text-align:center;font-family:'SF Mono',Menlo,monospace;font-size:24px;font-weight:600;letter-spacing:0.04em;padding:18px 20px;border-radius:14px;margin:0 0 22px;">
        ${ltrIsolate(opts.phoneNumber)}
      </div>
      <table cellspacing="0" cellpadding="0" style="width:100%;margin:0 0 22px;font-size:13px;border-collapse:collapse;">
        <tr>
          <td style="padding:8px 12px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px 0 0 8px;color:#6b7280;width:35%;">${t("activePlanLabel")}</td>
          <td style="padding:8px 12px;background:#fff;border:1px solid #e5e7eb;border-left:0;border-radius:0 8px 8px 0;color:#111827;font-weight:600;">${planLabel}</td>
        </tr>
      </table>
      <p style="font-size:13px;line-height:1.6;margin:0 0 22px;color:#6b7280;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px 14px;">
        ${trialLine}
      </p>
      <h2 style="font-size:15px;margin:0 0 14px;color:#111827;">${t("todoHeading")}</h2>
      ${recoHtml}
      <p style="font-size:12px;line-height:1.6;margin:28px 0 0;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px;">
        ${t("footerHtml")}
      </p>
    </div>
  `;

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Subscription confirmation (paiement HYP réussi)
// ──────────────────────────────────────────────────────────────────────
export async function sendSubscriptionConfirmationEmail(
  to: string,
  opts: {
    planKey: string;
    period: "monthly" | "annual";
    amount: number;
    /** "EUR" | "ILS" */
    currency: string;
    /** The person's own name; never the business name (lib/email-greeting.ts). */
    personName?: string | null;
    locale?: string | null;
    /** SITE4: the account's site (users.site). */
    site: Site;
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.subscriptionConfirmation", opts.site);
  const from = await senderForSite(opts.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "subscription_confirmation");
  if (!from) return SITE_SENDER_REFUSED;
  const homeUrl = `${siteBaseUrl(opts.site)}${accountHomePath(opts.site, locale)}`;
  const client = getResend();

  const plan = getLocalizedPlan(locale, opts.planKey);
  const planLabel = plan.name;
  const description = plan.tagline;
  const features = Array.isArray(plan.features) ? plan.features : [];
  const symbol = opts.currency === "ILS" ? "₪" : "€";
  const amountStr = `${opts.amount.toLocaleString(dateLocaleFor(locale), {
    maximumFractionDigits: 0,
  })} ${symbol}`;
  const periodLabel =
    opts.period === "annual" ? t("periodAnnual") : t("periodMonthly");
  const firstName = greetingName({ personName: opts.personName });
  const helloHtml = firstName
    ? t("helloWithName", { name: firstName })
    : t("helloNoName");

  const subject = t("subject", { plan: planLabel });
  const brand = siteBrand(opts.site);

  if (!client) {
    console.warn(
      `\n=================== SUBSCRIPTION EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:     ${to}` +
        `\nFrom:   ${from}` +
        `\nPlan:   ${planLabel} (${periodLabel})` +
        `\nAmount: ${amountStr}` +
        `\n======================================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const text =
    `${helloHtml}\n\n` +
    `${t("intro")}\n\n` +
    `${t("planLabel")} ${planLabel} — ${description}\n` +
    `${t("periodLabelText")} ${periodLabel}\n` +
    `${t("amountLabelText")} ${amountStr}\n\n` +
    (features.length
      ? `${t("includedHeading")}\n` +
        features.map((f) => `  • ${f}`).join("\n") +
        `\n\n`
      : "") +
    `${homeUrl}\n\n` +
    `${t("footer")}\n\n` +
    t("signature");

  const featuresHtml = features.length
    ? `<ul style="margin:0;padding-${dirFor(locale) === "rtl" ? "right" : "left"}:18px;font-size:13px;line-height:1.7;color:#374151;">` +
      features.map((f) => `<li>${f}</li>`).join("") +
      `</ul>`
    : "";

  // Header: the magenta→rose signature (as the recap and test mails); white
  // text stays AA on both stops (≥ 4.6:1).
  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:0 auto;padding:0;background:#fff;">
      <div style="background:linear-gradient(135deg,#be185d 0%,#db2777 100%);padding:36px 32px;text-align:center;border-radius:16px 16px 0 0;">
        <p style="margin:0 0 6px;font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#fff;font-weight:600;">${t("eyebrow")}</p>
        <h1 style="margin:0;font-size:28px;font-weight:700;color:#fff;letter-spacing:-0.01em;">${brand}</h1>
      </div>
      <div style="padding:32px;background:#fff;border:1px solid #e5e7eb;border-top:0;border-radius:0 0 16px 16px;">
        <h2 style="font-size:20px;margin:0 0 12px;color:#0e7490;font-weight:700;">✓ ${t("heading")}</h2>
        <p style="font-size:15px;line-height:1.6;margin:0 0 18px;color:#1f2937;">
          ${helloHtml}
        </p>
        <p style="font-size:14px;line-height:1.6;margin:0 0 18px;color:#475569;">
          ${t("intro")}
        </p>
        <table cellspacing="0" cellpadding="0" style="width:100%;margin:0 0 8px;font-size:13px;border-collapse:collapse;">
          <tr>
            <td style="padding:9px 12px;background:#f9fafb;border:1px solid #e5e7eb;color:#6b7280;width:38%;">${t("planLabel")}</td>
            <td style="padding:9px 12px;background:#fff;border:1px solid #e5e7eb;border-left:0;color:#111827;font-weight:600;">${planLabel}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;background:#f9fafb;border:1px solid #e5e7eb;border-top:0;color:#6b7280;">${t("periodLabel")}</td>
            <td style="padding:9px 12px;background:#fff;border:1px solid #e5e7eb;border-top:0;border-left:0;color:#111827;">${periodLabel}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;background:#f9fafb;border:1px solid #e5e7eb;border-top:0;border-radius:0 0 0 8px;color:#6b7280;">${t("amountLabel")}</td>
            <td style="padding:9px 12px;background:#fff;border:1px solid #e5e7eb;border-top:0;border-left:0;border-radius:0 0 8px 0;color:#111827;font-weight:600;">${amountStr}</td>
          </tr>
        </table>
        <p style="font-size:13px;line-height:1.6;margin:14px 0 18px;color:#6b7280;">${description}</p>
        ${
          featuresHtml
            ? `<h3 style="font-size:14px;margin:0 0 8px;color:#111827;">${t("includedHeading")}</h3>${featuresHtml}`
            : ""
        }
        <p style="margin:24px 0 0;">
          <a href="${homeUrl}" style="display:inline-block;background:linear-gradient(135deg,#be185d,#db2777);color:#fff;text-decoration:none;font-size:14px;font-weight:600;padding:10px 18px;border-radius:999px;">
            ${t("ctaButton")}
          </a>
        </p>
        <p style="font-size:12px;line-height:1.6;margin:24px 0 0;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:16px;">
          ${t("footer")}
        </p>
      </div>
    </div>
  `;

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Notification test email — déclenché depuis /dashboard quand le user
//   clique "Tester" sur le canal Email. Permet de valider la délivrance
//   et le rendu HTML/branding avant que les vrais recap d'appels partent.
// ──────────────────────────────────────────────────────────────────────
export async function sendNotificationTestEmail(
  to: string,
  opts: {
    /** The person's own name; never the business name (lib/email-greeting.ts). */
    personName?: string | null;
    locale?: string | null;
    /** SITE4: the account's site (users.site). */
    site: Site;
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.notificationTest", opts.site);
  // Tenant-triggered: never from the supplier's default sender (the route
  // already answers 503 not_configured; this is the second lock).
  const from = await senderForSite(opts.site, () => configuredEmailSender(), "notification_test");
  if (!from) return { ok: false, error: "sender_not_configured" };
  const brand = siteBrand(opts.site);
  const client = getResend();
  const name = greetingName({ personName: opts.personName });
  const hello = name ? t("hello", { name }) : t("helloNoName");
  const subject = t("subject");

  if (!client) {
    console.warn(
      `\n=================== NOTIF TEST EMAIL FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:      ${to}` +
        `\nFrom:    ${from}` +
        `\nSubject: ${subject}` +
        `\nName:    ${name ?? "-"}` +
        `\n==========================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  const text =
    `${hello}\n\n` +
    `${t("intro")}\n\n` +
    `${t("confirm")}\n\n` +
    t("signature");

  // Header: the magenta→rose signature of the owner recap mail (no pink→cyan,
  // its middle turns grey); white text stays AA on both stops (≥ 4.6:1).
  const html = `
    <div dir="${dirFor(locale)}" style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:560px;margin:0 auto;padding:0;background:#fff;">
      <div style="background:linear-gradient(135deg,#be185d 0%,#db2777 100%);padding:36px 32px;text-align:center;border-radius:16px 16px 0 0;">
        <p style="margin:0 0 6px;font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#fff;font-weight:600;">${t("eyebrow")}</p>
        <h1 style="margin:0;font-size:28px;font-weight:700;color:#fff;letter-spacing:-0.01em;">${brand}</h1>
      </div>
      <div style="padding:32px;background:#fff;border:1px solid #e5e7eb;border-top:0;border-radius:0 0 16px 16px;">
        <h2 style="font-size:20px;margin:0 0 12px;color:#0e7490;font-weight:700;">${t("heading")}</h2>
        <p style="font-size:15px;line-height:1.6;margin:0 0 20px;color:#1f2937;">
          ${hello}
        </p>
        <p style="font-size:14px;line-height:1.6;margin:0 0 16px;color:#475569;">
          ${t("intro")}
        </p>
        <div style="background:linear-gradient(135deg,#fdf2f8,#fce7f3);border:1px solid #db277733;border-radius:12px;padding:18px 20px;margin:24px 0;">
          <p style="margin:0;font-size:14px;color:#be185d;font-weight:600;">
            ✓ ${t("confirm")}
          </p>
        </div>
        <p style="font-size:12px;line-height:1.6;margin:0;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:20px;">
          ${t("footer")}
        </p>
      </div>
    </div>
  `;

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Post-call owner recap (lib/owner-recap-email-send.ts): the same recap
//   as the owner WhatsApp one, signed with the tenant's own business name.
//   Sent only when the owner switched it on and set an address.
// ──────────────────────────────────────────────────────────────────────
export async function sendOwnerRecapEmail(
  to: string,
  opts: {
    forOwner: string;
    fromNumber: string;
    businessName: string;
    locale?: string | null;
    /** SITE4: the tenant's site (users.site). */
    site: Site;
    /** The caller's dictated message, quoted first (lib/owner-message.ts). */
    ownerMessage?: OwnerMessage | null;
    /** The unconfirmed-write lines, at the top (lib/owner-recap/unconfirmed-lines.ts). */
    unconfirmedLines?: UnconfirmedLine[];
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.ownerRecap", opts.site);
  const { subject, text, html } = renderOwnerRecapEmail(
    {
      locale,
      forOwner: opts.forOwner,
      fromNumber: opts.fromNumber,
      businessName: opts.businessName,
      ownerMessage: opts.ownerMessage,
      ...(opts.unconfirmedLines?.length ? { unconfirmedLines: opts.unconfirmedLines } : {}),
    },
    (key, vars) => t(key, vars),
  );
  // Tenant-triggered: never from the supplier's default sender
  // (lib/owner-recap-email-send.ts already skips; this is the second lock).
  const from = await senderForSite(opts.site, () => configuredEmailSender(), "owner_recap");
  if (!from) return { ok: false, error: "sender_not_configured" };
  const client = getResend();

  if (!client) {
    // No recipient and no body in the logs: the recap is customer data.
    console.warn(`[email] owner recap not sent (no email key configured), subject: ${subject}`);
    return { ok: true, fallback: "console_log" };
  }

  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Confirmation code for the owner recap address (verified contacts, N2;
//   lib/recap-email-code/*). Tenant-triggered: never from the supplier's
//   default sender. The code is NEVER logged: without a key nothing is
//   printed but a neutral line, and the caller answers not_configured.
// ──────────────────────────────────────────────────────────────────────
export async function sendContactCodeEmail(
  to: string,
  opts: {
    code: string;
    locale?: string | null;
    /** SITE4: the tenant's site (users.site). */
    site: Site;
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.contactCode", opts.site);
  const { subject, text, html } = renderContactCodeEmail({ locale, code: opts.code }, (key) => t(key));
  const from = await senderForSite(opts.site, () => configuredEmailSender(), "contact_code");
  if (!from) return { ok: false, error: "sender_not_configured" };
  const client = getResend();
  if (!client) {
    console.warn("[email] confirmation code not sent (no email key configured)");
    return { ok: true, fallback: "console_log" };
  }
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Internal ops alert to admins (lib/alerts.ts). Plain text, not
//   localized: it goes to us, not to customers.
// ──────────────────────────────────────────────────────────────────────
export async function sendAdminAlertEmail(
  to: string,
  opts: { subject: string; body: string },
): Promise<SendResult> {
  const client = getResend();
  const from = process.env.EMAIL_FROM ?? FROM_DEFAULT;
  const subject = `🚨 [Tamara prod] ${opts.subject}`;

  if (!client) {
    console.warn(
      `\n=================== ADMIN ALERT FALLBACK (no RESEND_API_KEY) ===================` +
        `\nTo:      ${to}` +
        `\nSubject: ${subject}` +
        `\n${opts.body}` +
        `\n================================================================================\n`,
    );
    return { ok: true, fallback: "console_log" };
  }

  try {
    const res = await client.emails.send({ from, to: [to], subject, text: opts.body });
    if (res.error) {
      return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    }
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Usage warning at 80% / 100% of a product's included minutes (P2,
//   lib/usage-warnings.ts; behind USAGE_WARNINGS_ENABLED, off by default).
//   The account's own address. Nothing about it is logged: no recipient,
//   no body (the fallback prints the subject only).
// ──────────────────────────────────────────────────────────────────────
export async function sendUsageWarningEmail(to: string, input: WarningInput): Promise<SendResult> {
  const t = await emailT(input.locale, "Email.usageWarning", input.site);
  const nav = await getTranslations({ locale: input.locale, namespace: "DashboardNav" });
  const { subject, text, html } = renderUsageWarningEmail(input, (key: WarningKey, vars) => t(key, vars), {
    sales: nav("sales"),
    connect: nav("connect"),
  });
  const from = await senderForSite(input.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "usage_warning");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  if (!client) {
    console.warn(`[email] usage warning not sent (no email key configured), subject: ${subject}`);
    return { ok: true, fallback: "console_log" };
  }
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Multi-line order confirmation (P4, lib/order-email.ts). The legacy
//   single-plan email above (sendSubscriptionConfirmationEmail) is unchanged
//   and still sent for every legacy order. The fallback prints the subject only.
// ──────────────────────────────────────────────────────────────────────
export async function sendOrderConfirmationEmail(
  to: string,
  opts: {
    lines: readonly OrderLine[];
    period: "monthly" | "annual";
    amount: number;
    currency: string;
    locale?: string | null;
    /** SITE4: the payer's site (users.site). */
    site: Site;
  },
): Promise<SendResult> {
  const locale = normalizeLocale(opts.locale);
  const t = await emailT(locale, "Email.subscriptionConfirmation", opts.site);
  const { subject, text, html } = renderOrderConfirmationEmail(
    { lines: opts.lines, period: opts.period, amount: opts.amount, currency: opts.currency, locale, site: opts.site },
    (key: OrderEmailKey, vars) => t(key, vars),
  );
  const from = await senderForSite(opts.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "order_confirmation");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  if (!client) {
    console.warn(`[email] order confirmation not sent (no email key configured), subject: ${subject}`);
    return { ok: true, fallback: "console_log" };
  }
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Resend error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Renewal reminder (cron/billing, lib/renewal-reminder.ts; behind
//   RENEWAL_REMINDER_EMAIL, off by default). The account's own address.
//   Nothing about it is logged: the fallback prints the subject only.
// ──────────────────────────────────────────────────────────────────────
export async function sendRenewalReminderEmail(to: string, input: ReminderInput): Promise<SendResult> {
  const t = await emailT(input.locale, "Email.renewalReminder", input.site);
  const { subject, text, html } = renderRenewalReminderEmail(input, (key: ReminderKey, vars) => t(key, vars));
  const from = await senderForSite(input.site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "renewal_reminder");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  if (!client) {
    console.warn(`[email] renewal reminder not sent (no email key configured), subject: ${subject}`);
    return { ok: true, fallback: "console_log" };
  }
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   Expired numbers (lib/expired-numbers.ts): the release warning
// ──────────────────────────────────────────────────────────────────────
export async function sendExpiredNumberEmail(to: string, site: Site, input: ExpiredNumberInput): Promise<SendResult> {
  const t = await emailT(input.locale, "Email.expiredNumber", site);
  const { subject, text, html } = renderExpiredNumberEmail(input, (key, vars) => t(key, vars));
  const from = await senderForSite(site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "expired_number");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  if (!client) {
    // The subject carries the customer's number: not in the log.
    console.warn("[email] expired-number warning not sent (no email key configured)");
    return { ok: true, fallback: "console_log" };
  }
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" };
  }
}

// ──────────────────────────────────────────────────────────────────────
//   The customer's own agent stopped answering / works again (vox,
//   lib/connectors/agent-alert.ts). The account's own address.
// ──────────────────────────────────────────────────────────────────────
export async function sendAgentAlertEmail(to: string, site: Site, input: AgentAlertEmailInput): Promise<SendResult> {
  const t = await emailT(input.locale, "Email.agentAlert", site);
  const { subject, text, html } = renderAgentAlertEmail(input, (key, vars) => t(key, vars));
  const from = await senderForSite(site, () => process.env.EMAIL_FROM ?? FROM_DEFAULT, "agent_alert");
  if (!from) return SITE_SENDER_REFUSED;
  const client = getResend();
  if (!client) {
    // The subject carries the agent's name: not in the log.
    console.warn("[email] agent alert not sent (no email key configured)");
    return { ok: true, fallback: "console_log" };
  }
  try {
    const res = await client.emails.send({ from, to: [to], subject, text, html });
    if (res.error) return { ok: false, error: `${res.error.name}: ${res.error.message}` };
    return { ok: true, id: res.data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "send error" };
  }
}
