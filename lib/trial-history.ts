// ONE TRIAL PER VERIFIED E-MAIL (VP 05/12), SERVER-ONLY.
//
// A self-serve deletion must not buy a second trial. So an account's e-mail
// is REMEMBERED, per site, as a KEYED HASH, in trial_history:
//   email_hash = HMAC-SHA256(TRIAL_EMAIL_KEY, normaliseTrialEmail(email)) hex
// (lib/trial-email.ts: trim + lower-case, "+tag" dropped on every domain,
// Gmail dots removed + googlemail.com → gmail.com). No address in clear, no
// user id: the row outlives the account on purpose.
//
// WRITTEN (recordTrialHistory, an upsert; number_used only goes false → true):
//   - at account DELETION (lib/release-user.ts fullyDeleteUser, BEFORE the
//     users row and its cascade go);
//   - at TRIAL END (the trial-cleanup cron's pause, every pause path).
//   Only for an account that HAD A TRIAL (hadTrial below).
// READ (isReturningTrialEmail) when an account is VERIFIED: the password step
//   and a Google link (lib/auth/signup-setup.ts verifyAccountInTx) and a new
//   Google account, created verified (lib/auth/provision-tenant.ts). THREE
//   answers (TrialEmailStatus), one start each (signupTrialStart):
//     "fresh"      → today's trial;
//     "returning"  → a match on the verified address + the account's site:
//                    the trial ALREADY ENDED (trial_reused_at, `trial_reused`);
//     { unknown }  → the history could not be asked: the trial DEFERRED.
//
// THE KEY: TRIAL_EMAIL_KEY, a server env of at least 32 bytes (e.g. `openssl
// rand -hex 32`), never in the repo, a fixture or a log. ROTATING IT FORGETS
// EVERY PAST TRIAL: never rotate without a migration plan. Only a FINGERPRINT
// of it is stored (app_settings TRIAL_KEY_FINGERPRINT_SETTING = the first 8 hex
// of HMAC-SHA256(key, "fingerprint")), with the first row written; the monitor
// cron (checkTrialEmailKey) raises ONE critical alert a day when rows exist and
// the stored fingerprint is not the current key's.
//
// THE FAIL MODE (VP 17/12, « the cheaper option »; signupTrialStart is the ONE
// place that decides it): a missing / too short key, or a lookup error, at
// VERIFICATION → FAIL CLOSED, without blocking the sign-up: the account is
// still created, verified and signed in, its trial DEFERRED: trial_paused
// (the call gate refuses it, lib/trial.ts trialExhaustionCause "paused"),
// trial_ends_at = now, its per-product trials started and ended now, the
// marker users.trial_deferred_at / trial_deferred_cause, the admin-only event
// `trial_deferred` { cause }, and ONE admin alert per UTC day (key_missing)
// or per UTC hour (lookup_failed) (alertTrialDeferred). NOT « reused »: no
// trial_reused_at, no `trial_reused`. An admin starts the trial with the
// existing fresh trial (lib/trial-override.ts, which clears the marker). A
// deferred account never had a trial: its deletion remembers nothing
// (hadTrial). A WRITE error (deletion, trial end) still alerts once a day per
// cause (TRIAL_ONCE_ALERT_KEYS) and remembers nothing. Never throws into a
// sign-up, a deletion or a cron.

import { createHmac } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { alertAdmins, alertClock } from "@/lib/alerts";
import { trialLifetimeSql } from "@/lib/connectors/number-entitlement";
import { db } from "@/lib/db";
import { connectorNumberClaims, users } from "@/lib/db/schema";
import { isSite, type Site } from "@/lib/sites";
import { productTrialWindow } from "@/lib/product-trials";
import type { Product } from "@/lib/product-values";
import { accountTrialApplies, signupTrialEndsAt, TRIAL_PAUSED_STATUS } from "@/lib/trial";
import { normaliseTrialEmail } from "@/lib/trial-email";

type Env = Record<string, string | undefined>;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** db itself or a transaction (its .transaction opens a SAVEPOINT). */
type Runner = Pick<Tx, "transaction">;
type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

export const TRIAL_EMAIL_KEY_ENV = "TRIAL_EMAIL_KEY";
export const TRIAL_EMAIL_KEY_MIN_BYTES = 32;
/** app_settings key of the key's fingerprint (never the key). */
export const TRIAL_KEY_FINGERPRINT_SETTING = "trial_email_key_fingerprint";

/** Why a verification could not ask the history: users.trial_deferred_cause's closed values (the 0080 CHECK). */
export const TRIAL_DEFERRED_CAUSES = Object.freeze(["key_missing", "lookup_failed"] as const);
export type TrialDeferredCause = (typeof TRIAL_DEFERRED_CAUSES)[number];
export function isTrialDeferredCause(v: unknown): v is TrialDeferredCause {
  return typeof v === "string" && (TRIAL_DEFERRED_CAUSES as readonly string[]).includes(v);
}

/**
 * isReturningTrialEmail's answer: "fresh" (no history: today's trial),
 * "returning" (this e-mail already had a trial on the site) or `unknown` (the
 * history could not be asked: the trial is DEFERRED, never a fresh one).
 */
export type TrialEmailStatus = "fresh" | "returning" | { unknown: TrialDeferredCause };

/** The cause of an `unknown` answer, null for "fresh" / "returning". */
export function trialDeferredCauseOf(s: TrialEmailStatus): TrialDeferredCause | null {
  return typeof s === "object" && s !== null && isTrialDeferredCause(s.unknown) ? s.unknown : null;
}

/** One critical alert a day per cause. */
export const TRIAL_ONCE_ALERT_KEYS = Object.freeze({
  missingKey: "trial_email_key_missing",
  unavailable: "trial_history_unavailable",
  keyChanged: "trial_email_key_changed",
});
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** The sites whose ACCOUNT trial is remembered (reception, vox; leads' one trial is its sales trial). */
export function trialOnceSite(site: string | null | undefined): site is Site {
  return isSite(site) && accountTrialApplies(site);
}

/**
 * "HAD A TRIAL", in code: a VERIFIED, non-admin account on a trial-once site
 * whose trial is not DEFERRED. Every other verified account STARTED on the
 * sign-up trial (verifyAccountInTx / provisionTenant seed it trialing, or
 * ended for a returning e-mail), so a paid or a paused account had one too;
 * an unverified one never started its life (nothing to remember); an admin
 * is internal; a deferred one (trial_deferred_at set) never started its trial
 * (the admin's fresh trial clears the marker: from then on it had one).
 */
export function hadTrial(a: { emailVerified: boolean | null; role: string | null; site: string | null; trialDeferredAt: Date | string | null }): boolean {
  return a.emailVerified === true && a.role !== "admin" && trialOnceSite(a.site) && a.trialDeferredAt === null;
}

/** Test seams: the alert sender (default the real alertAdmins and its ledger). */
export const trialHistoryDeps: {
  alert: (a: { key: string; subject: string; body: string; dedupMs: number; severity: "critical" }) => Promise<unknown>;
} = {
  alert: (a) => alertAdmins(a),
};

/** The key's bytes, or null when unset / shorter than TRIAL_EMAIL_KEY_MIN_BYTES. Never logged. */
export function trialEmailKey(env: Env = process.env): Buffer | null {
  const raw = env[TRIAL_EMAIL_KEY_ENV];
  if (!raw) return null;
  const key = Buffer.from(raw, "utf8");
  return key.length >= TRIAL_EMAIL_KEY_MIN_BYTES ? key : null;
}

/** HMAC-SHA256(key, normalised e-mail) as hex. */
export function trialEmailHash(key: Buffer, email: string): string {
  return createHmac("sha256", key).update(normaliseTrialEmail(email), "utf8").digest("hex");
}

/** The first 8 hex chars of HMAC-SHA256(key, "fingerprint"): tells two keys apart, reveals nothing. */
export function trialEmailKeyFingerprint(key: Buffer): string {
  return createHmac("sha256", key).update("fingerprint", "utf8").digest("hex").slice(0, 8);
}

async function alertMissingKey(): Promise<void> {
  await trialHistoryDeps.alert({
    key: TRIAL_ONCE_ALERT_KEYS.missingKey,
    subject: "TRIAL_EMAIL_KEY missing: one trial per e-mail is OFF",
    body:
      `${TRIAL_EMAIL_KEY_ENV} is unset or shorter than ${TRIAL_EMAIL_KEY_MIN_BYTES} bytes on the web service.\n` +
      "New accounts are created with their trial DEFERRED (an admin starts it) and nothing is remembered at deletion or trial end.\n" +
      "Set it once (e.g. openssl rand -hex 32) and never rotate it.",
    dedupMs: DAY_MS,
    severity: "critical",
  });
}

async function alertUnavailable(where: string, e: unknown): Promise<void> {
  const cls = e instanceof Error ? e.constructor.name : typeof e;
  await trialHistoryDeps.alert({
    key: TRIAL_ONCE_ALERT_KEYS.unavailable,
    subject: "Trial history unavailable: nothing remembered",
    body: `The trial_history ${where} failed (${cls}). This account's e-mail was not remembered.`,
    dedupMs: DAY_MS,
    severity: "critical",
  });
}

/**
 * Did this e-mail already have a trial on `site`? Asked inside the caller's
 * transaction through a SAVEPOINT, so a failing lookup never aborts it.
 * No / short key → { unknown: "key_missing" } (the database is not asked);
 * a lookup error → { unknown: "lookup_failed" }. A site that is not
 * trial-once → "fresh", no lookup. Raises no alert itself: the caller, once
 * the account exists, raises alertTrialDeferred. Never throws.
 */
export async function isReturningTrialEmail(runner: Runner, email: string, site: Site, env: Env = process.env): Promise<TrialEmailStatus> {
  if (!trialOnceSite(site)) return "fresh";
  const key = trialEmailKey(env);
  if (!key) return { unknown: "key_missing" };
  const hash = trialEmailHash(key, email);
  try {
    return await runner.transaction(async (sp) => {
      const r = rowsOf((await sp.execute(sql`SELECT 1 FROM trial_history WHERE email_hash = ${hash} AND site = ${site} LIMIT 1`)) as Rows);
      return r.length > 0 ? ("returning" as const) : ("fresh" as const);
    });
  } catch {
    return { unknown: "lookup_failed" };
  }
}

/** The users fields a verification writes for its trial, per TrialEmailStatus. */
export type SignupTrialFields = {
  subscriptionStatus: string;
  trialEndsAt: Date;
  /** "returning" only. */
  trialReusedAt?: Date;
  /** unknown only. */
  trialDeferredAt?: Date;
  trialDeferredCause?: TrialDeferredCause;
};

/**
 * THE ONE DECISION of a verified account's trial start (both callers):
 *   "fresh"     → trialing, the site's trial end; per-product trials running;
 *   "returning" → ENDED: trial_paused, trial_ends_at = now, trial_reused_at;
 *   unknown     → DEFERRED: trial_paused, trial_ends_at = now, the marker
 *                 (trial_deferred_at / _cause), NO trial_reused_at.
 * `productTrialsEnded`: the per-product trial rows start AND end now (both
 * returning and deferred): every product reads as not running, so no product
 * trial can be served or started behind the admin's back; the admin's fresh
 * trial deletes and restarts them.
 */
export function signupTrialStart(
  status: TrialEmailStatus,
  site: Site,
  now: Date,
): { fields: SignupTrialFields; productTrialsEnded: boolean; returning: boolean; deferredCause: TrialDeferredCause | null } {
  const deferredCause = trialDeferredCauseOf(status);
  if (deferredCause) {
    return {
      fields: { subscriptionStatus: TRIAL_PAUSED_STATUS, trialEndsAt: now, trialDeferredAt: now, trialDeferredCause: deferredCause },
      productTrialsEnded: true,
      returning: false,
      deferredCause,
    };
  }
  if (status === "returning") return { fields: endedTrialFields(now), productTrialsEnded: true, returning: true, deferredCause: null };
  return { fields: { subscriptionStatus: "trialing", trialEndsAt: signupTrialEndsAt(site, now) }, productTrialsEnded: false, returning: false, deferredCause: null };
}

/**
 * The admin alert of a deferred account, raised by the caller AFTER the
 * account exists (after the commit on the password / link path). Dedup:
 * key_missing ONE per UTC day (`trial_deferred:key_missing:<YYYY-MM-DD>`),
 * lookup_failed ONE per UTC hour (`trial_deferred:lookup_failed:<YYYY-MM-DDTHH>`).
 * No address, no account id (the dedup would show one account of many).
 */
export function trialDeferredAlertKey(cause: TrialDeferredCause, now: Date): string {
  const iso = now.toISOString();
  return cause === "key_missing" ? `trial_deferred:key_missing:${iso.slice(0, 10)}` : `trial_deferred:lookup_failed:${iso.slice(0, 13)}`;
}

/** `now` defaults to alertAdmins' clock (production: the real time), so the key's day / hour and the ledger agree. */
export async function alertTrialDeferred(cause: TrialDeferredCause, now: Date = new Date(alertClock.now())): Promise<void> {
  try {
    await trialHistoryDeps.alert({
      key: trialDeferredAlertKey(cause, now),
      subject:
        cause === "key_missing"
          ? "Trial deferred (key_missing): TRIAL_EMAIL_KEY is missing"
          : "Trial deferred (lookup_failed): the trial history lookup failed",
      body:
        (cause === "key_missing"
          ? `${TRIAL_EMAIL_KEY_ENV} is unset or shorter than ${TRIAL_EMAIL_KEY_MIN_BYTES} bytes on the web service: the one-trial-per-e-mail check cannot run.\n`
          : "The trial_history lookup failed at verification: the one-trial-per-e-mail check could not answer.\n") +
        "New accounts are created and signed in, with their trial DEFERRED (paused, never started; users.trial_deferred_at set).\n" +
        "An admin can start each one's trial with the existing fresh-trial control (Admin → the user → Agent → the number standing block).\n" +
        (cause === "key_missing" ? "Set the key once (e.g. openssl rand -hex 32) and never rotate it." : "Check the database; this alert repeats at most once an hour."),
      dedupMs: cause === "key_missing" ? DAY_MS : HOUR_MS,
      severity: "critical",
    });
  } catch {
    // An alert never breaks a sign-up.
  }
}

/**
 * A RETURNING e-mail's account: the SAME state as a trial that ended (the
 * trial-cleanup cron's pause): paused, trial_ends_at = now. #554's number
 * entitlement then refuses a number as for any paused trial (409
 * account_inactive), the billing / compte pages show the paused trial.
 */
export function endedTrialFields(now: Date): { subscriptionStatus: string; trialEndsAt: Date; trialReusedAt: Date } {
  return { subscriptionStatus: TRIAL_PAUSED_STATUS, trialEndsAt: now, trialReusedAt: now };
}

/** A returning account's per-product trial row: started and ended now ("used", never startable again). */
export function endedProductTrialWindow(now: Date, product: Product): { startedAt: Date; endsAt: Date; minutesIncluded: number } {
  return { ...productTrialWindow(now, product), endsAt: now };
}

/**
 * THE MARKER of a DEFERRED account (VP 17/12): users.trial_deferred_at /
 * trial_deferred_cause + ONE admin-only event `trial_deferred` { cause } (no
 * address), written with the account's creation / verification.
 */
export const TRIAL_DEFERRED_EVENT = "trial_deferred";

export function trialDeferredEvent(userId: string, cause: TrialDeferredCause) {
  return {
    level: "warn",
    source: "auth",
    event: TRIAL_DEFERRED_EVENT,
    message: `Account ${userId} started with its trial deferred (${cause}): an admin can start it with the fresh trial`,
    userId,
    metadata: { cause },
  };
}

/** The users fields trialDeferredFrom reads. */
export type TrialDeferredRow = { trialDeferredAt: Date | null; trialDeferredCause: string | null };
/** What the loaders expose (`trialDeferred`): the cause, or null when not deferred. */
export type TrialDeferred = { cause: TrialDeferredCause } | null;

/**
 * The loaders' flag, pure, on the users row: deferred = trial_deferred_at set
 * (the admin's fresh trial clears it). An unknown stored cause reads as
 * lookup_failed (never « not deferred »: the account is still paused).
 */
export function trialDeferredFrom(u: TrialDeferredRow): TrialDeferred {
  if (u.trialDeferredAt === null) return null;
  return { cause: isTrialDeferredCause(u.trialDeferredCause) ? u.trialDeferredCause : "lookup_failed" };
}

/**
 * THE MARKER of a returning e-mail's account (VP 05/12): users.trial_reused_at
 * (read by trialReused) + ONE audit event `trial_reused` { site } (no address,
 * never read back), both written with the account's creation / verification
 * when isReturningTrialEmail matched.
 */
export const TRIAL_REUSED_EVENT = "trial_reused";

export function trialReusedEvent(userId: string, site: Site) {
  return {
    level: "info",
    source: "auth",
    event: TRIAL_REUSED_EVENT,
    message: `Account ${userId} started with its trial ended: this e-mail already had a trial on ${site}`,
    userId,
    metadata: { site },
  };
}

/** The users fields trialReused reads. */
export type TrialReusedRow = { subscriptionStatus: string; trialReusedAt: Date | null; trialRestartedAt: Date | null };

/**
 * The vox pages' flag (« Votre essai a déjà été utilisé. »), pure, on the
 * users row: paused AND created with its trial ended (trial_reused_at) AND no
 * admin fresh trial since (a granted trial is a real trial again).
 */
export function trialReusedFrom(u: TrialReusedRow): boolean {
  return (
    u.subscriptionStatus === TRIAL_PAUSED_STATUS &&
    u.trialReusedAt !== null &&
    (u.trialRestartedAt === null || u.trialRestartedAt.getTime() < u.trialReusedAt.getTime())
  );
}

/**
 * The vox pages' trial state, from ONE row: `paused` = the trial is over
 * (trial_paused: the add line says adding is part of the plan), `reused` =
 * trialReusedFrom (a returning e-mail; also paused), `deferred` =
 * trialDeferredFrom (the history could not be asked; also paused, never
 * « reused »).
 */
export type TrialState = { paused: boolean; reused: boolean; deferred: TrialDeferred };

/** Every flag on the account's row: ONE primary-key read, no events scan. Fail-open: all false / null on any read error. */
export async function trialStateFor(userId: string): Promise<TrialState> {
  try {
    const [u] = await db
      .select({
        subscriptionStatus: users.subscriptionStatus,
        trialReusedAt: users.trialReusedAt,
        trialRestartedAt: users.trialRestartedAt,
        trialDeferredAt: users.trialDeferredAt,
        trialDeferredCause: users.trialDeferredCause,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return u
      ? { paused: u.subscriptionStatus === TRIAL_PAUSED_STATUS, reused: trialReusedFrom(u), deferred: trialDeferredFrom(u) }
      : { paused: false, reused: false, deferred: null };
  } catch {
    return { paused: false, reused: false, deferred: null };
  }
}

/** trialReusedFrom on the account's row (trialStateFor's `reused`). Fail-open: false on any read error. */
export async function trialReused(userId: string): Promise<boolean> {
  return (await trialStateFor(userId)).reused;
}

export type TrialHistoryCause = "deletion" | "trial_end";

/**
 * Remembers `userId`'s e-mail on its site when it HAD A TRIAL (hadTrial: a
 * deferred account never did, so nothing is written for it):
 * upsert (email_hash, site); trial_used_at kept from the first write;
 * number_used = the account ever reached a number purchase (#554's lifetime
 * predicate, trialLifetimeSql), and only ever goes false → true. Records the
 * key's fingerprint with the first row. Call it BEFORE the users row is
 * deleted. Never throws (no key / an error → its daily alert).
 */
export async function recordTrialHistory(
  userId: string,
  cause: TrialHistoryCause,
  env: Env = process.env,
  /** db itself (every caller) or a test's fake. */
  runner: Pick<typeof db, "execute" | "transaction"> = db,
): Promise<"recorded" | "skipped" | "failed"> {
  try {
    const [u] = rowsOf(
      (await runner.execute(sql`SELECT email, site, email_verified, role, trial_deferred_at FROM users WHERE id = ${userId}`)) as Rows,
    ) as { email: string; site: string; email_verified: boolean; role: string | null; trial_deferred_at: Date | string | null }[];
    if (!u || !hadTrial({ emailVerified: u.email_verified, role: u.role, site: u.site, trialDeferredAt: u.trial_deferred_at ?? null })) return "skipped";
    const key = trialEmailKey(env);
    if (!key) {
      await alertMissingKey();
      return "failed";
    }
    const C = connectorNumberClaims;
    const [n] = rowsOf(
      (await runner.execute(sql`SELECT count(*)::int AS n FROM ${C} WHERE ${C.userId} = ${userId} AND ${trialLifetimeSql()}`)) as Rows,
    ) as { n: number }[];
    const numberUsed = Number(n?.n ?? 0) > 0;
    await runner.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO trial_history (email_hash, site, trial_used_at, number_used)
        VALUES (${trialEmailHash(key, u.email)}, ${u.site}, now(), ${numberUsed})
        ON CONFLICT (email_hash, site) DO UPDATE
          SET number_used = trial_history.number_used OR EXCLUDED.number_used
      `);
      await tx.execute(sql`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (${TRIAL_KEY_FINGERPRINT_SETTING}, ${trialEmailKeyFingerprint(key)}, now())
        ON CONFLICT (key) DO NOTHING
      `);
    });
    return "recorded";
  } catch (e) {
    await alertUnavailable(cause === "deletion" ? "write at deletion" : "write at trial end", e);
    return "failed";
  }
}

export type TrialKeyCheck = "ok" | "missing_key" | "no_rows" | "changed" | "error";

/**
 * The monitor's check (every tick; the alerts dedup to one a day):
 *   - no key → the missing-key alert only;
 *   - rows exist AND the stored fingerprint is not the current key's → ONE
 *     critical alert ("TRIAL_EMAIL_KEY changed");
 *   - no rows, or the same key → nothing.
 * Rows without a stored fingerprint (not written by recordTrialHistory) →
 * the current one is recorded. Never throws.
 */
export async function checkTrialEmailKey(env: Env = process.env): Promise<TrialKeyCheck> {
  const key = trialEmailKey(env);
  if (!key) {
    await alertMissingKey();
    return "missing_key";
  }
  try {
    const [any] = rowsOf((await db.execute(sql`SELECT 1 FROM trial_history LIMIT 1`)) as Rows);
    if (!any) return "no_rows";
    const current = trialEmailKeyFingerprint(key);
    const [stored] = rowsOf(
      (await db.execute(sql`SELECT value FROM app_settings WHERE key = ${TRIAL_KEY_FINGERPRINT_SETTING}`)) as Rows,
    ) as { value: string }[];
    if (!stored) {
      await db.execute(sql`
        INSERT INTO app_settings (key, value, updated_at) VALUES (${TRIAL_KEY_FINGERPRINT_SETTING}, ${current}, now())
        ON CONFLICT (key) DO NOTHING
      `);
      return "ok";
    }
    if (stored.value === current) return "ok";
    await trialHistoryDeps.alert({
      key: TRIAL_ONCE_ALERT_KEYS.keyChanged,
      subject: "TRIAL_EMAIL_KEY changed: past trials are no longer recognised",
      body:
        `${TRIAL_EMAIL_KEY_ENV} on the web service is not the key the trial history was written with.\n` +
        "Every e-mail remembered before the change can start a new trial. Put the previous key back.",
      dedupMs: DAY_MS,
      severity: "critical",
    });
    return "changed";
  } catch (e) {
    await alertUnavailable("key check", e);
    return "error";
  }
}
