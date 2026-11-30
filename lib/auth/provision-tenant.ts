import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import type { Door } from "@/lib/door-values";
import { neutralSeed, seedForNewAccount } from "@/lib/neutral-seed";
import { recordNotifyRequest } from "@/lib/product-notify";
import { type PlanKey } from "@/lib/plans";
import { TRIAL_CAPS_ENFORCED } from "@/lib/product-trial-caps";
import { signupDoorTrial } from "@/lib/product-trials";
import { insertProductTrial } from "@/lib/product-trials-start";
import { offerOfProduct, siteAllows } from "@/lib/site-offers";
import type { AccountProductsRecord, ProductEntry } from "@/lib/product-values";
import { publicAvailability, signupDoorNotify } from "@/lib/public-offer";
import type { Site } from "@/lib/sites";
import { SiteClosedError, siteOpen } from "@/lib/sites-live";
import {
  getOnboardingGreetingByPlan,
  getOnboardingTemplateByPlan,
} from "@/lib/settings";
import { signupTrialEndsAt, siteTrialTerms } from "@/lib/trial";

interface ProvisionTenantInput {
  email: string;
  displayName: string;
  plan: PlanKey;
  locale: string;
  /** true pour les comptes OAuth (Google verifie deja l'email). */
  emailVerified: boolean;
  /**
   * Hash bcrypt pour le provider Credentials. Omis pour les comptes OAuth
   * sans mot de passe — un hash d'un secret aleatoire est alors stocke.
   */
  passwordHash?: string | null;
  /**
   * The landing page's door (lib/door.ts), set ONCE here at account creation.
   * Omitted / null = NULL in the DB, read as "reception".
   */
  door?: Door | null;
  /**
   * SITE2: the site the account is created on (lib/auth/account-lookup.ts
   * currentSite). Required so no sign-up path can forget it; "reception"
   * (every caller until SITE3) is also the column default.
   */
  site: Site;
}

/**
 * Cree un nouveau tenant : ligne `users` (trialing + plan + locale) puis
 * `agentConfigs` bootstrap avec la persona du PLAN choisi (cascade
 * admin-template par plan → persona hardcodee par plan). Factorise depuis le
 * server action signup classique ET le callback signIn Google pour garantir
 * un setup identique quel que soit le mode d'inscription.
 */
/** users.products written for every new reception account (P3). */
export const SIGNUP_PRODUCTS: AccountProductsRecord = { base: "reception_multi", addons: [] };

/** SITE6: users.products of a new vox account: the connect product ONLY. */
export const VOX_SIGNUP_PRODUCTS: AccountProductsRecord = { base: "connect", addons: [] };

/** SITE10: users.products of a new leads account: the sales product (Centre d'appels) ONLY. */
export const LEADS_SIGNUP_PRODUCTS: AccountProductsRecord = { base: "sales", addons: [] };

/**
 * SITE6: the product a new account is born with, per site. With SITE_HOSTS
 * unset every sign-up is on "reception" (currentSite), so this is today's
 * SIGNUP_PRODUCTS for every account.
 */
export function signupProductsFor(site: Site): AccountProductsRecord {
  // A fresh object each time: the insert must never share a mutable constant.
  if (site === "vox") return { base: VOX_SIGNUP_PRODUCTS.base, addons: [] };
  if (site === "leads") return { base: LEADS_SIGNUP_PRODUCTS.base, addons: [] };
  return { base: SIGNUP_PRODUCTS.base, addons: [] };
}

export async function provisionTenant(
  input: ProvisionTenantInput,
  opts: {
    /** Test seam: the env productTrialStartable / publicAvailability read (default process.env). */
    env?: Record<string, string | undefined>;
    /** Test seam: the notify-me writer (default recordNotifyRequest). */
    recordNotify?: (userId: string, product: ProductEntry) => Promise<unknown>;
  } = {},
) {
  const { email, displayName, plan, locale, emailVerified } = input;
  // SITE10: no account is ever created on a site that is not open (leads
  // until SITES_LIVE names it). Asked BEFORE anything is written; every
  // sign-up path (the e-mail sign-up action, Google) comes through here.
  if (!siteOpen(input.site, opts.env ?? process.env)) throw new SiteClosedError(input.site);

  // passwordHash est notNull en DB. Pour un compte OAuth (Google) sans mot de
  // passe, on stocke la SENTINELLE "" — un marqueur explicite « aucun mot de
  // passe défini ». Ça permet de détecter de façon fiable un compte Google
  // (vs un compte email) pour afficher le bon message ("connectez-vous avec
  // Google") au lieu d'un "identifiants incorrects" trompeur. Le login
  // email/mdp reste impossible (authorize refuse explicitement passwordHash
  // vide) tant que l'user n'a pas défini de mot de passe (cf. /set-password).
  const passwordHash = input.passwordHash ?? "";

  // Free trial demarre a la creation, duree definie dans lib/trial.ts.
  // SITE10: one trial rule per site (lib/trial.ts SITE_TRIAL_RULES): the
  // account trial (14 d) for reception / vox, today's value; for leads, the
  // sales trial's end from the same instant as its row below.
  const signedUpAt = new Date();
  const trialEndsAt = signupTrialEndsAt(input.site, signedUpAt);

  const [created] = await db
    .insert(users)
    .values({
      email,
      passwordHash,
      displayName,
      role: "user",
      subscriptionStatus: "trialing",
      subscriptionPlan: plan,
      trialEndsAt,
      emailVerified,
      locale,
      // SITE10: a leads account's door is "sales" (its only product), so
      // /dashboard lands on the campaigns dashboard (lib/dashboard-nav.ts).
      door: input.site === "leads" ? "sales" : (input.door ?? null),
      site: input.site,
      // P3: every NEW reception account, whatever its door, starts on
      // reception_multi (what the trial rule granted before); SITE6: a vox
      // account on connect only. Existing accounts are never written: this is
      // the only place users.products is set at sign-up.
      products: signupProductsFor(input.site),
    })
    .returning();

  // SITE6: a vox account buys nothing and gets the connect product only. No
  // door trial / notify (the door is the reception site's landing), no
  // per-plan reception template: the NEUTRAL seed, because the call engine
  // needs a config row. Its number is taken when the first agent is added
  // (B5), never here or at /onboarding (POST /api/onboarding/provision
  // answers 409 wrong_site).
  if (input.site === "vox") {
    // The vox trial: 14 days OR 100 minutes, whichever first. The account-wide
    // trial above (trialing + trialEndsAt = 14 d, the 100-min gate at call
    // answering, lib/agent/session-config/trial-gate.ts) enforces it; the
    // connect trial row records the same terms (PRODUCT_TRIAL_OVERRIDES).
    await insertProductTrial(created.id, "connect", new Date());
    const neutral = neutralSeed(locale);
    await db.insert(agentConfigs).values({
      userId: created.id,
      instructions: neutral.instructions,
      greetingInstructions: neutral.greeting,
      primaryLanguage: neutral.primaryLanguage,
    });
    await alertAdmins({
      key: `trial_signup:${created.id}`,
      subject: "New trial signup",
      body: signupNotice({ email, displayName, plan, locale, trialEndsAt, site: input.site }),
      dedupMs: 365 * 24 * 3600_000,
    });
    return created;
  }

  // SITE10: a leads account gets the sales product only (signupProductsFor)
  // and buys nothing at sign-up: no number (a leads account never gets an
  // inbound route), no door trial / notify (the door is reception's
  // landing), no reception template: the NEUTRAL seed, because the shared
  // call engine reads a config row. Its ONE trial is the sales trial (VP:
  // 7 days OR 30 outbound minutes, whichever first; lib/trial.ts
  // SITE_TRIAL_RULES): its row is written now, the dispatcher's sales trial
  // cap (lib/campaigns/sales-trial-gate.ts) enforces both bounds, and the
  // account trial never applies (users.trial_ends_at = the row's end; the
  // trial-cleanup cron skips leads). Nothing dials while CAMPAIGN_DISPATCH
  // is not "on" anyway.
  if (input.site === "leads") {
    await insertProductTrial(created.id, "sales", signedUpAt);
    const neutral = neutralSeed(locale);
    await db.insert(agentConfigs).values({
      userId: created.id,
      instructions: neutral.instructions,
      greetingInstructions: neutral.greeting,
      primaryLanguage: neutral.primaryLanguage,
    });
    await alertAdmins({
      key: `trial_signup:${created.id}`,
      subject: "New trial signup",
      body: signupNotice({ email, displayName, plan, locale, trialEndsAt, site: input.site }),
      dedupMs: 365 * 24 * 3600_000,
    });
    return created;
  }

  // P3: the door's product, when it is not reception, gets its per-product
  // trial (7 days / 30 min) — only if that trial is startable now (flag on
  // AND cap enforced). Otherwise no row: it stays "available" for later.
  const env = opts.env ?? process.env;
  const doorTrial = signupDoorTrial(input.door ?? null, env, TRIAL_CAPS_ENFORCED);
  // One product family per site (lib/site-offers.ts): a leads account never
  // starts a Connect door trial (reception: everything today, SITE11).
  if (doorTrial && siteAllows(input.site, offerOfProduct(doorTrial))) await insertProductTrial(created.id, doorTrial, new Date());

  // The door's product is NOT usable yet (the public `available` the sign-up
  // page reads): record its "prévenez-moi" row now, so the page's "you will
  // be told first" holds without a second click. Usable → no row (the door
  // trial above applies, or the product simply stays "available"). The two
  // never overlap: the trial needs the flag on, the record needs it off.
  // FAIL-OPEN: the account already exists; a failed record never fails the
  // sign-up (error class only in the log, no PII). Idempotent (ON CONFLICT).
  const notifyProduct = signupDoorNotify(input.door ?? null, publicAvailability(env));
  if (notifyProduct) {
    try {
      await (opts.recordNotify ?? recordNotifyRequest)(created.id, notifyProduct);
    } catch (e) {
      console.error(`[provision-tenant] signup notify record failed: ${e instanceof Error ? e.constructor.name : typeof e}`);
    }
  }

  // Bootstrap agent_config. Cascade: the admin's per-plan template/greeting
  // (/admin → Persona template) → else a NEUTRAL persona in the account's
  // language (lib/neutral-seed.ts: no customer's business fact — the
  // business reaches the agent through its own company sheet).
  const [templatesByPlan, greetingsByPlan] = await Promise.all([
    getOnboardingTemplateByPlan(),
    getOnboardingGreetingByPlan(),
  ]);
  const seed = seedForNewAccount(plan, locale, templatesByPlan, greetingsByPlan);

  await db.insert(agentConfigs).values({
    userId: created.id,
    instructions: seed.instructions,
    greetingInstructions: seed.greeting,
    primaryLanguage: seed.primaryLanguage,
  });

  // The founder calls every new trial within 48 h (2026-11 plan): one
  // WhatsApp per signup (and email when Resend is set). Best-effort, never
  // blocks the signup; alertAdmins never throws.
  await alertAdmins({
    key: `trial_signup:${created.id}`,
    subject: "New trial signup",
    body: signupNotice({ email, displayName, plan, locale, trialEndsAt, site: input.site }),
    dedupMs: 365 * 24 * 3600_000,
  });

  return created;
}

/** Founder notification text for a new trial (internal, never shown to tenants). */
export function signupNotice(u: {
  email: string;
  displayName?: string | null;
  plan: string;
  locale?: string | null;
  trialEndsAt: Date;
  /** SITE10: the account's site (its trial terms, lib/trial.ts siteTrialTerms); omitted = reception's. */
  site?: Site;
}): string {
  const terms = siteTrialTerms(u.site);
  return [
    `${u.displayName?.trim() || "(no name)"} <${u.email}>`,
    `Plan: ${u.plan} · language: ${u.locale ?? "?"}`,
    `Trial ends: ${u.trialEndsAt.toISOString().slice(0, 10)} (${terms.days} days / ${terms.minutes} min)`,
    "Call them within 48 h.",
  ].join("\n");
}
