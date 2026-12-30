// The PASSWORD STEP of the neutral sign-up (VP, #536 changes). SERVER-ONLY.
//
//   POST /api/auth/verify-code  (the right code) → issueSetupToken → { setup }
//   POST /api/auth/set-password { setup, password } → activateWithSetup
//
// `setup`: 32 random bytes (base64url) handed to the browser once; only its
// sha256 is stored, in one app_settings row `signup_setup:<sha256 hex>` →
// { u: userId, s: site }, written on the database clock. Single use, bound to
// the account AND the site, valid SETUP_TTL_MINUTES.
//
// activateWithSetup is the moment the account's LIFE STARTS (VP): ONE
// transaction
//   1. consumes the setup (DELETE … RETURNING: single use even under
//      concurrency; only a fresh one of THIS site);
//   2. locks the account, which must still be UNVERIFIED on this site;
//   3. sets the password hash and email_verified = true, and resets
//      everything else of the users row to the sign-up seed: every column
//      but id / email / site / locale / door / created_at back to its schema
//      default, then the sign-up values (trialing, the trial plan, the site's
//      products, the TRIAL CLOCK from now);
//   4. resets agent_configs to the seed (provision-tenant's agentConfigSeed)
//      and restarts the per-product trials from now (signupTrialProducts).
// Then (after the commit) the "New trial signup" admin alert: it counts real
// accounts, so it fires here and not at sign-up.

import { createHash, randomBytes } from "node:crypto";

import { getTableColumns, sql, type SQL } from "drizzle-orm";

import { accountInUse } from "@/lib/auth/account-in-use";
import { agentConfigSeed, alertNewTrialSignup, signupProductsFor, signupTrialProducts } from "@/lib/auth/provision-tenant";
import { db } from "@/lib/db";
import { accountProductTrials, agentConfigs, events, users } from "@/lib/db/schema";
import { scrubbedEventRow } from "@/lib/event-pii";
import { signupTimeZoneValue } from "@/lib/display-timezone";
import type { Door } from "@/lib/door-values";
import { TRIAL_PLAN_KEY } from "@/lib/plans";
import { productTrialWindow } from "@/lib/product-trials";
import { isSite, type Site } from "@/lib/sites";
import {
  alertTrialDeferred,
  endedProductTrialWindow,
  isReturningTrialEmail,
  signupTrialStart,
  trialDeferredEvent,
  trialReusedEvent,
  type TrialDeferredCause,
} from "@/lib/trial-history";

import { SETUP_TTL_MINUTES } from "@/lib/auth/signup-setup-policy";

export { SETUP_TTL_MINUTES };
export const SETUP_PREFIX = "signup_setup:";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

/** The stored key of a setup (sha256 hex of the token). */
export const setupRowKey = (setup: string) => `${SETUP_PREFIX}${createHash("sha256").update(setup, "utf8").digest("hex")}`;
const SETUP_SHAPE = /^[A-Za-z0-9_-]{43}$/;
export const isSetupShaped = (v: unknown): v is string => typeof v === "string" && SETUP_SHAPE.test(v);

/** A fresh setup for `userId` on `site`. Only its hash is stored. */
export async function issueSetupToken(userId: string, site: Site): Promise<string> {
  const setup = randomBytes(32).toString("base64url");
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${setupRowKey(setup)}, ${JSON.stringify({ u: userId, s: site })}, now())
  `);
  sweepStale();
  return setup;
}

/** users columns a verification keeps; every other one goes back to its schema default. */
const KEPT = new Set(["id", "email", "site", "locale", "door", "createdAt", "passwordHash", "emailVerified"]);

/** Every users column but KEPT → its schema default (no default and nullable → NULL). */
function seedReset(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, col] of Object.entries(getTableColumns(users))) {
    if (KEPT.has(key)) continue;
    const c = col as unknown as { hasDefault: boolean; default?: unknown; notNull: boolean };
    if (c.hasDefault && c.default !== undefined) out[key] = c.default as SQL | unknown;
    else if (!c.notNull) out[key] = null;
    else throw new Error(`users.${key}: NOT NULL without a default; decide its seed value here`);
  }
  return out;
}

export interface Activated {
  id: string;
  email: string;
  site: Site;
  locale: string;
  trialEndsAt: Date;
  /** ONE TRIAL PER VERIFIED E-MAIL: this e-mail already had a trial on this site → started ENDED. */
  returningEmail: boolean;
  /** The history could not be asked (lib/trial-history.ts): the trial is DEFERRED, with this cause; null otherwise. */
  trialDeferredCause: TrialDeferredCause | null;
  /** The account already held something: verified, its password set, everything else (its trial's dates too) as it was. */
  kept?: true;
}

/**
 * Consumes `setup` and activates its account (see the header). null = one
 * generic refusal: malformed, unknown, used, expired, another site's, or an
 * account no longer unverified on this site. Nothing is written then.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * THE verification of an account (one code path for every way in: the
 * password step, a Google link, a password reset). Inside the caller's transaction: locks the
 * account, which must be UNVERIFIED on `site`, sets `passwordHash` and
 * email_verified = true, resets the users row to its sign-up seed (trial clock
 * from now), agent_configs to the seed and the per-product trials from now.
 * null = no such unverified account (nothing written). An account that already
 * holds something (lib/auth/account-in-use.ts) is NEVER put back to the seed:
 * verified, the password set, nothing else touched (leads: its zone too, when
 * none is stored). The "New trial
 * signup" alert is the caller's, AFTER its commit (alertActivated).
 * ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): the verified address
 * already had a trial on this site → the same seed, but the trial ALREADY
 * ENDED (paused, trial_ends_at = now, the per-product trials started and
 * ended now). The history cannot be asked (no key, a lookup error) → the
 * trial DEFERRED (paused, the trial_deferred marker, never « reused »):
 * lib/trial-history.ts signupTrialStart decides all three.
 */
export async function verifyAccountInTx(
  tx: Tx,
  userId: string,
  site: Site,
  passwordHash: string,
  env: Record<string, string | undefined> = process.env,
  opts: { timeZone?: unknown } = {},
): Promise<Activated | null> {
  const [row] = rowsOf(
    (await tx.execute(sql`
      SELECT id, email, locale, door, trial_ends_at FROM users
       WHERE id = ${userId} AND site = ${site} AND email_verified = false
       FOR UPDATE
    `)) as Rows,
  ) as { id: string; email: string; locale: string | null; door: string | null; trial_ends_at?: string | Date | null }[];
  if (!row) return null;

  const now = new Date();
  const timeZoneWrite = signupTimeZoneValue(site, opts.timeZone);
  if (await accountInUse(tx, row.id)) {
    const missingZone = site === "leads" ? { timeZone: sql`coalesce(${users.timeZone}, ${timeZoneWrite})` } : {};
    await tx.update(users).set({ passwordHash, emailVerified: true, ...missingZone }).where(sql`${users.id} = ${row.id}`);
    const trialEndsAt = row.trial_ends_at ? new Date(row.trial_ends_at) : now;
    return { id: row.id, email: row.email, site, locale: row.locale ?? "fr", trialEndsAt, returningEmail: false, trialDeferredCause: null, kept: true };
  }
  const start = signupTrialStart(await isReturningTrialEmail(tx, row.email, site, env), site, now);
  const { returning: returningEmail, deferredCause } = start;
  const trialEndsAt = start.fields.trialEndsAt;
  const locale = row.locale ?? "fr";
  const door: Door | null = row.door === "reception" || row.door === "sales" || row.door === "connect" ? row.door : null;
  await tx
    .update(users)
    .set({
      ...seedReset(),
      passwordHash,
      emailVerified: true,
      displayName: "",
      role: "user",
      // The trial's status and end; the returning account's flag
      // (trial_reused_at) or the deferred account's marker (trial_deferred_at /
      // _cause); neither otherwise (seedReset leaves them NULL).
      ...start.fields,
      subscriptionPlan: TRIAL_PLAN_KEY,
      products: signupProductsFor(site),
      ...(site === "leads" ? { door: "sales" as const } : {}),
      // F4: the zone, in THIS transaction (lib/display-timezone.ts): the
      // browser's on a VOX account (canonical name, or NULL when absent /
      // invalid: never a refusal), the site's one zone on a LEADS account.
      // Reception: nothing (the column is its BOOKING zone, G2); seedReset
      // leaves it NULL.
      ...(timeZoneWrite !== undefined ? { timeZone: timeZoneWrite } : {}),
    })
    .where(sql`${users.id} = ${row.id}`);

  // agent_configs back to the seed, the per-product trials from now.
  await tx.delete(agentConfigs).where(sql`${agentConfigs.userId} = ${row.id}`);
  await tx.insert(agentConfigs).values({ userId: row.id, ...(await agentConfigSeed(site, TRIAL_PLAN_KEY, locale, tx)) });
  await tx.delete(accountProductTrials).where(sql`${accountProductTrials.userId} = ${row.id}`);
  for (const product of signupTrialProducts(site, door, env)) {
    const w = start.productTrialsEnded ? endedProductTrialWindow(now, product) : productTrialWindow(now, product);
    await tx.insert(accountProductTrials).values({ userId: row.id, product, startedAt: w.startedAt, endsAt: w.endsAt, minutesIncluded: w.minutesIncluded });
  }
  // The returning account's marker (the vox pages' trialReused) or the
  // deferred account's event, once, in this transaction.
  if (returningEmail) await tx.insert(events).values(scrubbedEventRow(trialReusedEvent(row.id, site)));
  if (deferredCause) await tx.insert(events).values(scrubbedEventRow(trialDeferredEvent(row.id, deferredCause)));
  return { id: row.id, email: row.email, site, locale, trialEndsAt, returningEmail, trialDeferredCause: deferredCause };
}

/** The "New trial signup" alert of a just-verified account, and a deferred trial's admin alert (after the commit). */
export async function alertActivated(a: Activated): Promise<void> {
  if (a.kept) return; // no trial started
  await alertNewTrialSignup({
    id: a.id,
    email: a.email,
    plan: TRIAL_PLAN_KEY,
    locale: a.locale,
    trialEndsAt: a.trialEndsAt,
    site: a.site,
    returningEmail: a.returningEmail,
    trialDeferredCause: a.trialDeferredCause,
  });
  if (a.trialDeferredCause) await alertTrialDeferred(a.trialDeferredCause);
}

/** verifyAccountInTx in its own transaction, then its alert. A Google link's path (passwordHash ""). */
export async function verifyAccount(
  userId: string,
  site: Site,
  passwordHash: string,
  env: Record<string, string | undefined> = process.env,
): Promise<Activated | null> {
  const a = await db.transaction((tx) => verifyAccountInTx(tx, userId, site, passwordHash, env));
  if (a) await alertActivated(a);
  return a;
}

export async function activateWithSetup(
  setup: unknown,
  site: Site,
  passwordHash: string,
  env: Record<string, string | undefined> = process.env,
  opts: { timeZone?: unknown } = {},
): Promise<Activated | null> {
  if (!isSetupShaped(setup)) return null;
  const REFUSED = new Error("setup refused");
  let activated: Activated | null = null;
  try {
    await db.transaction(async (tx) => {
      const [claimed] = rowsOf(
        (await tx.execute(sql`
          DELETE FROM app_settings
           WHERE key = ${setupRowKey(setup)}
             AND updated_at > now() - make_interval(mins => ${SETUP_TTL_MINUTES})
             AND (value::jsonb ->> 's') = ${site}
          RETURNING value
        `)) as Rows,
      ) as { value: string }[];
      if (!claimed) throw REFUSED;
      const v = JSON.parse(claimed.value) as { u?: unknown; s?: unknown };
      if (typeof v.u !== "string" || !isSite(v.s) || v.s !== site) throw REFUSED;
      activated = await verifyAccountInTx(tx, v.u, site, passwordHash, env, opts);
      if (!activated) throw REFUSED;
    });
  } catch (e) {
    if (e === REFUSED) return null;
    throw e;
  }
  const a = activated as Activated | null;
  if (a) await alertActivated(a);
  return a;
}

const SWEEP_EVERY_MS = 60_000;
let lastSweep = -Infinity;

/** Best effort, at most once a minute per process. */
function sweepStale(): void {
  const now = Date.now();
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  void db
    .execute(sql`
      DELETE FROM app_settings
       WHERE starts_with(key, ${SETUP_PREFIX})
         AND updated_at < now() - make_interval(mins => ${SETUP_TTL_MINUTES * 2})
    `)
    .catch(() => {});
}
