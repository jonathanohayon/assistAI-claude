// The inbound trial gate, MOVED from lib/agent/session-config/inbound.ts so the
// worker's inbound call and the dashboard's agentState share ONE definition of
// "this account's trial refuses calls now". SERVER-ONLY.

import { and, eq, gt, sql } from "drizzle-orm";

import { inboundCallLanguages } from "@/lib/agent/inbound-served-engine";
import { db } from "@/lib/db";
import { calls, users } from "@/lib/db/schema";
import { expiredGraceState } from "@/lib/expired-grace";
import type { ResolvedTenant } from "@/lib/tenant";
import { signupTrialGateApplies, trialExhaustionCause, type TrialExhaustionCause } from "@/lib/trial";

export { signupTrialGateApplies };

export interface TrialGateUser {
  id: string;
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  role: string | null;
  /** users.trial_restarted_at: the latest admin fresh trial (NULL = never). */
  trialRestartedAt: Date | null;
  /** users.paid_until: an EXPIRED account's grace counts from it (lib/expired-grace.ts). */
  paidUntil: Date | null;
  /** users.site: the account trial's rule depends on it (lib/trial.ts signupTrialGateApplies); absent = reception. */
  site?: string | null;
}

/**
 * Why the inbound gate refuses: a trial cause (lib/trial.ts
 * trialExhaustionCause) or "expired" (a paid period ended more than
 * EXPIRED_GRACE_DAYS ago, or expired with no paid_until: lib/expired-grace.ts).
 */
export type InboundRefusalCause = TrialExhaustionCause | "expired";

/** The account fields the trial count needs (the caller's already-loaded users row). */
export type TrialCountUser = { id: string; trialRestartedAt: Date | null };

/**
 * The query of the sign-up trial count. trial_restarted_at NULL (every
 * account but an admin fresh trial's) → exactly the query from before this
 * feature (no extra clause, no extra read); set → only the calls after it.
 */
export function signupTrialSecondsQuery(user: TrialCountUser) {
  return db
    .select({
      seconds: sql<number>`coalesce(sum(${calls.durationSeconds}), 0)::int`,
    })
    .from(calls)
    .where(user.trialRestartedAt ? and(eq(calls.userId, user.id), gt(calls.createdAt, user.trialRestartedAt)) : eq(calls.userId, user.id));
}

/**
 * The seconds the sign-up trial gate counts: every calls row of the account,
 * all time (no billing period), or, after an admin's FRESH TRIAL
 * (users.trial_restarted_at), the calls since it. The ONE count, shared by
 * the gate, the trial-cleanup minutes pause and the billing display, so they
 * can never disagree. Takes the caller's users row: no extra read.
 */
export async function signupTrialSecondsUsed(user: TrialCountUser): Promise<number> {
  const [usage] = await signupTrialSecondsQuery(user);
  return usage?.seconds ?? 0;
}

/** The same count for a caller without the row (display pages, never the call path): one PK read first. */
export async function signupTrialSecondsUsedById(userId: string): Promise<number> {
  const [u] = await db.select({ trialRestartedAt: users.trialRestartedAt }).from(users).where(eq(users.id, userId)).limit(1);
  return signupTrialSecondsUsed({ id: userId, trialRestartedAt: u?.trialRestartedAt ?? null });
}

/**
 * null = calls allowed. Otherwise the inbound config is refused (403
 * trial_exhausted): a trialing account past its time or minutes, a paused
 * one, or an EXPIRED paid account past its grace (lib/expired-grace.ts
 * expiredGraceState: paid_until + EXPIRED_GRACE_DAYS; no paid_until = refused,
 * fail closed). Admins are exempt. Reads call durations only for a trialing /
 * paused non-admin account, exactly as the inbound handler always did; the
 * expired check reads nothing (the caller's row).
 * `cause` names the condition that refused; the inbound handler logs it in
 * its event, agentState maps it to its reason. trialSecondsUsed is 0 for
 * "expired" (no count read).
 */
export async function inboundTrialRefusal(
  user: TrialGateUser,
  now: Date = new Date(),
  /** The trial count (tests inject one); unset = the real read, signupTrialSecondsUsed. */
  countSeconds: (user: TrialGateUser) => Promise<number> = signupTrialSecondsUsed,
): Promise<{ trialSecondsUsed: number; cause: InboundRefusalCause } | null> {
  if (expiredGraceState(user, now).refused) return { trialSecondsUsed: 0, cause: "expired" };
  if (!signupTrialGateApplies(user)) return null;
  const trialSecondsUsed = await countSeconds(user);
  const cause = trialExhaustionCause({
    subscriptionStatus: user.subscriptionStatus,
    trialEndsAt: user.trialEndsAt,
    trialSecondsUsed,
    role: user.role,
    now,
  });
  return cause ? { trialSecondsUsed, cause } : null;
}

/** The languages the worker has a refusal recording in; any other → no `language` key (the worker's own default). */
export const REFUSAL_LANGUAGES = ["fr", "en", "he"] as const;
export type RefusalLanguage = (typeof REFUSAL_LANGUAGES)[number];

/**
 * The 403 body of every inbound trial_exhausted refusal (a paused / ended
 * trial and an expired account past its grace alike):
 * { error: "trial_exhausted", language? }. `language` = the account's call
 * language, from THE function the 200 config serves primaryLanguage from
 * (lib/agent/inbound-served-engine.ts inboundCallLanguages, the account's own
 * call: no routed connector agent, whose route is never resolved for a
 * refused call). Only fr / en / he; anything else → omitted. Nothing else is
 * ever in the body (no cause, no account data): the worker keys on
 * 403 + error (src/config-refusal.ts refusalFromResponse).
 */
export function trialExhaustedBody(
  config: Pick<ResolvedTenant["config"], "primaryLanguage" | "personaConfig">,
): { error: "trial_exhausted"; language?: RefusalLanguage } {
  const { language } = inboundCallLanguages(config, null).callLanguage;
  return (REFUSAL_LANGUAGES as readonly string[]).includes(language)
    ? { error: "trial_exhausted", language: language as RefusalLanguage }
    : { error: "trial_exhausted" };
}
