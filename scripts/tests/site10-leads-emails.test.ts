// SITE10 (L4): every account e-mail a LEADS account can receive, rendered by
// the REAL send functions of lib/email.ts (Resend faked in-process: nothing
// is sent; the admin alert injected: nothing is alerted), with SITE_HOSTS set:
//   1. all 33 payloads (11 e-mails x fr/he/en: verification, trial warning,
//      trial paused, welcome, subscription, notification test, owner recap
//      (the digest), contact code, usage warning, order confirmation,
//      renewal reminder; the password reset in part 3) are sent FROM
//      EMAIL_FROM_LEADS, every app link is on the leads origin, never on
//      reception's, and the brand is "Tamara" (never "Leads Tamara");
//   2. with a sentinel brand the render equals reception's EXACTLY except the
//      brand slots, the links, the sender and the sentence of part 6 (nothing
//      else hard-codes a leads name; the persona "Tamara" untouched);
//   3. the password-reset e-mail: its link on leads, sent from the leads sender;
//   4. a sales order / sales usage warning (the leads product): leads sender + links;
//   5. EMAIL_FROM_LEADS unset: every one refused (nothing sent, reception's
//      sender never used), one alert key per site;
//   6. the code, reset and "already registered" e-mails say which address they
//      are for (fr / en, html and text), the configured one; reception and vox
//      say nothing of the kind, and neither does a leads e-mail in Hebrew.
// Mock data only (example.com / example.test).
// Run with: npx tsx scripts/tests/site10-leads-emails.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { publicAppOrigin, reminderBillingUrl } from "../../lib/renewal-reminder";
import type { Site } from "../../lib/sites";

const FIXTURE = new URL("./fixtures/site4-reception-emails.json", import.meta.url);
const SITE_HOSTS = "reception=app.example.com,www.app.example.com;leads=leads.example.com;vox=vox.example.com";
const LEADS_FROM = "Leads <noreply@leads.example.com>";

type Email = typeof import("../../lib/email");

/** The 11 account e-mails in the three locales: the exact inputs the fixture was recorded with. */
async function renderAll(e: Email, site: Site): Promise<void> {
  const feats = { calendar: true, crm: true, whatsapp_recap: true } as never;
  for (const locale of ["fr", "he", "en"]) {
    await e.sendVerificationEmail("a@example.com", "1234", locale, site);
    await e.sendTrialWarningEmail("a@example.com", { phoneNumber: "+972500000000", minutesLeft: 2880, locale, warningDays: 2, site });
    await e.sendTrialDeletedEmail("a@example.com", { phoneNumber: null, locale, site });
    await e.sendWelcomeEmail("a@example.com", {
      personName: "Dana",
      phoneNumber: "+972500000000",
      planKey: "premium",
      features: feats,
      trialEndsAt: new Date("2026-12-01T10:00:00Z"),
      locale,
      site,
    });
    await e.sendSubscriptionConfirmationEmail("a@example.com", { planKey: "premium", period: "monthly", amount: 99, currency: "EUR", personName: "Dana", locale, site });
    await e.sendNotificationTestEmail("a@example.com", { locale, site });
    await e.sendOwnerRecapEmail("a@example.com", {
      forOwner: "Name: Tamara Cohen\nReason: Tamara",
      fromNumber: "+15550100001",
      businessName: "Tamara Salon",
      locale,
      site,
    });
    await e.sendContactCodeEmail("a@example.com", { code: "123456", locale, site });
    const wl = locale as "fr" | "he" | "en";
    await e.sendUsageWarningEmail("a@example.com", { locale: wl, entry: "reception", threshold: 80, usedMinutes: 80, includedMinutes: 100, overageRate: "0.39 €", site });
    await e.sendOrderConfirmationEmail("a@example.com", {
      lines: [{ kind: "base", product: "reception_multi", period: "monthly", amount: 169 }],
      period: "monthly",
      amount: 169,
      currency: "EUR",
      locale,
      site,
    });
    await e.sendRenewalReminderEmail("a@example.com", { locale: wl, paidUntil: new Date("2026-12-01T10:00:00Z"), link: reminderBillingUrl(site, wl, publicAppOrigin(site)), site });
  }
}

/** What part 6's sentence adds to a code e-mail in `locale`, to the letter: one line of text, one paragraph. */
const CODE_LINES: Record<string, string> = {
  fr: "Ce code sert à créer votre compte sur leads.example.com.",
  en: "This code is for creating your account on leads.example.com.",
};
/** That e-mail without them; each must be there exactly once. */
function withoutAddress<M extends { text: string; html: string }>(m: M, line: string): M {
  const text = `${line}\n\n`;
  const html = `\n      <p style="font-size:14px;line-height:1.6;margin:24px 0;color:#555;">${line}</p>`;
  assert.deepEqual([m.text.split(text).length, m.html.split(html).length], [2, 2], "the sentence, once in each part");
  return { ...m, text: m.text.replace(text, ""), html: m.html.replace(html, "") };
}

async function main() {
  // The fixture was recorded with the trial e-mails' button: checkout OPEN
  // (VP 07/12: leads follows PLAN_CHECKOUT like reception; closed → no button,
  // scripts/tests/readiness-trial-emails.test.ts).
  process.env.PLAN_CHECKOUT = "on";
  process.env.SITE_HOSTS = SITE_HOSTS;
  delete process.env.APP_URL;
  delete process.env.EMAIL_FROM_VOX;
  process.env.EMAIL_FROM_LEADS = LEADS_FROM;
  const { siteEmailDeps, SITE_BRANDS } = await import("../../lib/site-email");
  const alerts: { key: string }[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a);
    return true;
  };
  siteEmailDeps.log = () => {};
  const e = await import("../../lib/email");
  const golden = JSON.parse(readFileSync(FIXTURE, "utf8")) as unknown[];

  // ── 1. Leads sender, leads links, the provisional brand ───────────────
  sentEmails.length = 0;
  await renderAll(e, "leads");
  assert.equal(sentEmails.length, 33, "leads: 33 sent");
  for (const [i, m] of sentEmails.entries()) {
    assert.equal(m.from, LEADS_FROM, `leads #${i}: EMAIL_FROM_LEADS, never reception's`);
    const dump = `${m.subject}\n${m.text}\n${m.html}`;
    assert.doesNotMatch(dump, /https?:\/\/(app\.example\.com|www\.app\.example\.com|aitamara\.com|vox\.example\.com)/, `leads #${i}: no reception / vox link`);
    assert.doesNotMatch(dump, /(Vox|Leads) Tamara/, `leads #${i}: never another brand`);
    if (i % 11 !== 6 && i % 11 !== 7) assert.match(dump, /Tamara/, `leads #${i}: the brand`);
  }
  const all = JSON.stringify(sentEmails);
  assert.ok(all.includes('href=\\"https://leads.example.com/dashboard/billing\\"'), "leads billing button");
  assert.ok(all.includes('href=\\"https://leads.example.com/dashboard\\"'), "leads dashboard button");
  assert.ok(all.includes("https://leads.example.com/fr/dashboard/billing"), "leads renewal link");
  assert.ok(all.includes(">Tamara</h1>"), "leads header brand");
  assert.equal(sentEmails[5].subject, "🔔 Test des notifications Tamara", "the brand in a subject");
  assert.equal(alerts.length, 0);
  console.log("ok: 1. leads: 33 e-mails from EMAIL_FROM_LEADS, links on leads only, brand \"Tamara\"");

  // ── 2. Only the brand slots, the links and the sender differ ─────────
  const brands = SITE_BRANDS as Record<Site, string>;
  brands.leads = "\u27e6BRAND\u27e7";
  sentEmails.length = 0;
  await renderAll(e, "leads");
  brands.leads = "Tamara";
  for (let i = 0; i < 33; i++) {
    const line = i % 11 === 0 ? CODE_LINES[["fr", "he", "en"][i / 11]] : undefined; // the code e-mail
    const back = JSON.stringify({ ...(line ? withoutAddress(sentEmails[i], line) : sentEmails[i]), from: "-" })
      .replaceAll("\u27e6BRAND\u27e7", "Tamara")
      .replace(/leads\.example\.com\/((fr|he|en)\/)?dashboard/g, "aitamara.com/$1dashboard");
    assert.ok(back === JSON.stringify({ ...(golden[i] as object), from: "-" }), `leads #${i}: only brand slots, links, sender and address differ from reception`);
  }
  console.log("ok: 2. leads = reception except the {brand} slots, the links and the sender (no other leads name)");

  // ── 3. Password reset ────────────────────────────────────────────────
  const { passwordResetLink } = await import("../../lib/password-reset/policy");
  sentEmails.length = 0;
  for (const locale of ["fr", "he", "en"]) await e.sendPasswordResetEmail("a@example.com", passwordResetLink("leads", locale, "mock-token"), locale, "leads");
  assert.equal(sentEmails.length, 3);
  for (const m of sentEmails) {
    assert.equal(m.from, LEADS_FROM);
    assert.match(m.text, /https:\/\/leads\.example\.com\//, "reset link on leads");
    assert.doesNotMatch(`${m.text}${m.html}`, /app\.example\.com|aitamara\.com/);
  }
  console.log("ok: 3. password reset: leads link, leads sender");

  // ── 4. The leads product itself ──────────────────────────────────────
  sentEmails.length = 0;
  await e.sendOrderConfirmationEmail("a@example.com", { lines: [{ kind: "base", product: "sales", period: "monthly", amount: 149 }], period: "monthly", amount: 149, currency: "EUR", locale: "fr", site: "leads" });
  await e.sendUsageWarningEmail("a@example.com", { locale: "fr", entry: "sales", threshold: 80, usedMinutes: 320, includedMinutes: 400, overageRate: "0.39 €", site: "leads" });
  assert.equal(sentEmails.length, 2);
  for (const m of sentEmails) {
    assert.equal(m.from, LEADS_FROM);
    assert.doesNotMatch(`${m.text}${m.html}`, /app\.example\.com|aitamara\.com/);
  }
  console.log("ok: 4. sales order + sales usage warning: leads sender and links");

  // ── 5. EMAIL_FROM_LEADS unset: refused ───────────────────────────────
  delete process.env.EMAIL_FROM_LEADS;
  sentEmails.length = 0;
  alerts.length = 0;
  await renderAll(e, "leads");
  assert.equal(sentEmails.length, 0, "nothing sent (never from reception's sender)");
  assert.equal(alerts.length, 33);
  assert.ok(alerts.every((a) => a.key === "site4_email_sender_missing:leads"));
  console.log("ok: 5. EMAIL_FROM_LEADS unset: all refused, one alert key");

  // ── 6. The address an account e-mail is for ──────────────────────────
  {
    process.env.EMAIL_FROM_LEADS = LEADS_FROM;
    process.env.EMAIL_FROM_VOX = "Vox <noreply@vox.example.com>";
    const send = async (kind: string, locale: string | null, site: Site) => {
      sentEmails.length = 0;
      if (kind === "code") await e.sendVerificationEmail("a@example.com", "123456", locale, site);
      if (kind === "reset") await e.sendPasswordResetEmail("a@example.com", passwordResetLink(site, locale, "mock-token"), locale, site);
      if (kind === "registered") await e.sendSignupAttemptEmail("a@example.com", locale, site, false);
      if (kind === "registered-google") await e.sendSignupAttemptEmail("a@example.com", locale, site, true);
      assert.equal(sentEmails.length, 1);
      return sentEmails[0];
    };
    const LINES: Record<string, { fr: string; en: string }> = {
      code: { fr: "Ce code sert à créer votre compte sur HOST.", en: "This code is for creating your account on HOST." },
      reset: { fr: "Ce lien sert à choisir un nouveau mot de passe pour votre compte sur HOST.", en: "This link is for choosing a new password for your account on HOST." },
      registered: { fr: "Votre compte existant est sur HOST.", en: "Your existing account is on HOST." },
      "registered-google": { fr: "Votre compte existant est sur HOST.", en: "Your existing account is on HOST." },
    };
    const any = Object.values(LINES).flatMap((l) => [l.fr, l.en]).map((l) => l.split("HOST")[0]);
    for (const [kind, lines] of Object.entries(LINES)) {
      for (const hosts of [SITE_HOSTS, "reception=app.example.com;leads=calls.example.net,www.calls.example.net;vox=vox.example.com"]) {
        process.env.SITE_HOSTS = hosts;
        const host = hosts === SITE_HOSTS ? "leads.example.com" : "calls.example.net";
        for (const locale of ["fr", "en", null, "de"]) {
          const m = await send(kind, locale, "leads");
          const line = lines[locale === "en" ? "en" : "fr"].replace("HOST", host);
          assert.equal(m.text.split(line).length, 2, `${kind} ${locale} ${host}: once in the text`);
          assert.ok(m.text.includes(`\n${line}\n\n`), `${kind} ${locale}: a line of its own`);
          assert.equal(m.html.split(`${line}</p>`).length, 2, `${kind} ${locale} ${host}: once in the html`);
          assert.ok(!m.subject.includes(host), `${kind}: not in the subject`);
        }
        const without = [await send(kind, "he", "leads")];
        for (const site of ["reception", "vox"] as const) for (const locale of ["fr", "en", "he"]) without.push(await send(kind, locale, site));
        for (const m of without) for (const start of any) assert.ok(!`${m.html}${m.text}`.includes(start), `${kind}: nothing for reception, vox and Hebrew`);
      }
      // No configured address: no sentence, never reception's address in it.
      process.env.SITE_HOSTS = "reception=app.example.com";
      const m = await send(kind, "fr", "leads");
      for (const start of any) assert.ok(!`${m.html}${m.text}`.includes(start), `${kind}: no address, no sentence`);
    }
    console.log("ok: 6. leads: code, reset and already-registered e-mails name the configured address, fr and en, html and text; reception, vox and Hebrew do not");
  }

  console.log("ALL SITE10 LEADS EMAIL TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
