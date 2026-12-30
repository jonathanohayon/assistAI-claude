import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { accountProductTrials, agentConfigs, events, users } from "@/lib/db/schema";
import { scrubbedEventRow } from "@/lib/event-pii";
import type { Door } from "@/lib/door-values";
import { neutralSeed, seedForNewAccount } from "@/lib/neutral-seed";
import { recordNotifyRequest } from "@/lib/product-notify";
import { type PlanKey } from "@/lib/plans";
import { TRIAL_CAPS_ENFORCED } from "@/lib/product-trial-caps";
import { signupDoorTrial } from "@/lib/product-trials";
import { insertProductTrial } from "@/lib/product-trials-start";
import { offerOfProduct, siteAllows } from "@/lib/site-offers";
import type { AccountProductsRecord, Product, ProductEntry } from "@/lib/product-values";
import { publicAvailability, signupDoorNotify } from "@/lib/public-offer";
import type { Site } from "@/lib/sites";
import { SiteClosedError, siteOpen } from "@/lib/sites-live";
import {
  getOnboardingGreetingByPlan,
  getOnboardingTemplateByPlan,
  type SettingsReader,
} from "@/lib/settings";
import { siteTrialTerms } from "@/lib/trial";
import {
  alertTrialDeferred,
  endedProductTrialWindow,
  isReturningTrialEmail,
  signupTrialStart,
  trialDeferredEvent,
  trialReusedEvent,
  type TrialDeferredCause,
} from "@/lib/trial-history";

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

/**
 * The agent_configs seed of a new account: the NEUTRAL seed for vox / leads
 * (the shared call engine needs a config row), else the admin's per-plan
 * template / greeting → a neutral persona in the account's language. Also
 * what verification resets the config to (lib/auth/activate-account.ts): `on` =
 * its transaction, which reads the templates and writes the seed together.
 */
export async function agentConfigSeed(site: Site, plan: string, locale: string, on: SettingsReader = db) {
  if (site === "vox" || site === "leads") {
    const neutral = neutralSeed(locale);
    return { instructions: neutral.instructions, greetingInstructions: neutral.greeting, primaryLanguage: neutral.primaryLanguage };
  }
  const [templatesByPlan, greetingsByPlan] = await Promise.all([getOnboardingTemplateByPlan(on), getOnboardingGreetingByPlan(on)]);
  const seed = seedForNewAccount(plan as PlanKey, locale, templatesByPlan, greetingsByPlan);
  return { instructions: seed.instructions, greetingInstructions: seed.greeting, primaryLanguage: seed.primaryLanguage };
}

/**
 * The per-product trials a new account starts with: vox the connect trial,
 * leads the sales trial (its ONE trial), reception the door's product when
 * that trial is startable now and the site allows it. Also what verification
 * restarts (lib/auth/activate-account.ts).
 */
export function signupTrialProducts(site: Site, door: Door | null, env: Record<string, string | undefined>): Product[] {
  if (site === "vox") return ["connect"];
  if (site === "leads") return ["sales"];
  const doorTrial = signupDoorTrial(door, env, TRIAL_CAPS_ENFORCED);
  return doorTrial && siteAllows(site, offerOfProduct(doorTrial)) ? [doorTrial] : [];
}

/** Test seam: the alert sender (default the real alertAdmins and its ledger). */
export const signupAlertDeps: { alert: (a: { key: string; subject: string; body: string; dedupMs: number }) => Promise<unknown> } = {
  alert: (a) => alertAdmins(a),
};

/** The founder's "New trial signup" alert: ONE per account, sent when the account is VERIFIED. */
export async function alertNewTrialSignup(u: {
  id: string;
  email: string;
  displayName?: string | null;
  plan: string;
  locale?: string | null;
  trialEndsAt: Date;
  site: Site;
  returningEmail?: boolean;
  trialDeferredCause?: TrialDeferredCause | null;
}) {
  // The founder calls every new trial within 48 h (2026-11 plan): one
  // WhatsApp per signup (and email when Resend is set). Best-effort;
  // alertAdmins never throws.
  await signupAlertDeps.alert({
    key: `trial_signup:${u.id}`,
    // ONE TRIAL PER VERIFIED E-MAIL: a returning e-mail's account started
    // with its trial ENDED; a deferred one (the history could not be asked)
    // with its trial DEFERRED, never called « returning ». The subject says
    // so (no more of the address than the body already shows).
    subject: newTrialSignupSubject(u),
    body: signupNotice(u),
    dedupMs: 365 * 24 * 3600_000,
  });
}

/** The founder's alert subject: deferred wins (it is never « returning »). */
export function newTrialSignupSubject(u: { returningEmail?: boolean; trialDeferredCause?: TrialDeferredCause | null }): string {
  if (u.trialDeferredCause) return `New trial signup: trial deferred (${u.trialDeferredCause}), no trial until an admin starts it`;
  return u.returningEmail ? "New trial signup (returning e-mail: no new trial)" : "New trial signup";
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
  const env = opts.env ?? process.env;
  // SITE10: no account is ever created on a site that is not open (leads
  // until SITES_LIVE names it). Asked BEFORE anything is written; every
  // sign-up path (the e-mail sign-up action, Google) comes through here.
  if (!siteOpen(input.site, env)) throw new SiteClosedError(input.site);

  // passwordHash est notNull en DB. Sans mot de passe (un compte Google, ou
  // un compte e-mail pas encore vérifié : le mot de passe se choisit à la
  // vérification, POST /api/auth/set-password) on stocke la SENTINELLE "" :
  // credentials authorize la refuse toujours (aucun hash n'est comparé).
  const passwordHash = input.passwordHash ?? "";

  // SITE10: one trial rule per site (lib/trial.ts SITE_TRIAL_RULES). For an
  // e-mail sign-up (unverified) this clock is provisional: verification
  // restarts it (lib/auth/activate-account.ts), the account's life starts there.
  const signedUpAt = new Date();
  // ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): a VERIFIED account
  // (Google) whose address already had a trial on this site is created with
  // its trial ALREADY ENDED, as verifyAccountInTx does for the other paths;
  // the history cannot be asked → its trial DEFERRED (signupTrialStart).
  // An unverified sign-up is asked at its verification ("fresh" here: its
  // provisional clock, restarted then).
  const start = signupTrialStart(emailVerified ? await isReturningTrialEmail(db, email, input.site, env) : "fresh", input.site, signedUpAt);
  const { returning: returningEmail, deferredCause } = start;
  const trialEndsAt = start.fields.trialEndsAt;

  const [created] = await db
    .insert(users)
    .values({
      email,
      passwordHash,
      displayName,
      role: "user",
      // The trial's status and end; the returning account's flag
      // (trial_reused_at) or the deferred account's marker (trial_deferred_at
      // / _cause); neither otherwise (as before).
      ...start.fields,
      subscriptionPlan: plan,
      emailVerified,
      locale,
      // SITE10: a leads account's door is "sales" (its only product), so
      // /dashboard lands on the campaigns dashboard (lib/dashboard-nav.ts).
      door: input.site === "leads" ? "sales" : (input.door ?? null),
      site: input.site,
      // P3 / SITE6 / SITE10: the account's products at sign-up, per site.
      products: signupProductsFor(input.site),
    })
    .returning();

  // SITE6 (vox: connect trial, 14 d OR 100 min, no door trial / notify),
  // SITE10 (leads: the sales trial, its ONE trial), P3 (reception: the
  // door's product trial when startable).
  for (const product of signupTrialProducts(input.site, input.door ?? null, env)) {
    if (start.productTrialsEnded) {
      await db.insert(accountProductTrials).values({ userId: created.id, product, ...endedProductTrialWindow(signedUpAt, product) });
    } else {
      await insertProductTrial(created.id, product, signedUpAt);
    }
  }

  // The returning account's marker (the vox pages' trialReused) or the
  // deferred account's event, once.
  if (returningEmail) await db.insert(events).values(scrubbedEventRow(trialReusedEvent(created.id, input.site)));
  if (deferredCause) await db.insert(events).values(scrubbedEventRow(trialDeferredEvent(created.id, deferredCause)));

  // Reception only: the door's product is NOT usable yet → its
  // "prévenez-moi" row now. FAIL-OPEN, idempotent (ON CONFLICT).
  if (input.site === "reception") {
    const notifyProduct = signupDoorNotify(input.door ?? null, publicAvailability(env));
    if (notifyProduct) {
      try {
        await (opts.recordNotify ?? recordNotifyRequest)(created.id, notifyProduct);
      } catch (e) {
        console.error(`[provision-tenant] signup notify record failed: ${e instanceof Error ? e.constructor.name : typeof e}`);
      }
    }
  }

  await db.insert(agentConfigs).values({ userId: created.id, ...(await agentConfigSeed(input.site, plan, locale)) });

  // The alert counts REAL accounts: a verified one (Google) now; an e-mail
  // sign-up's at verification (lib/auth/activate-account.ts).
  if (emailVerified) {
    await alertNewTrialSignup({ id: created.id, email, displayName, plan, locale, trialEndsAt, site: input.site, returningEmail, trialDeferredCause: deferredCause });
  }
  // The deferred trial's admin alert (dedup per UTC day / hour), once the account exists.
  if (deferredCause) await alertTrialDeferred(deferredCause);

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
