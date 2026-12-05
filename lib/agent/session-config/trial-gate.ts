// The inbound trial gate, MOVED from lib/agent/session-config/inbound.ts so the
// worker's inbound call and the dashboard's agentState share ONE definition of
// "this account's trial refuses calls now". SERVER-ONLY.

import { and, eq, gt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { calls, users } from "@/lib/db/schema";
import { signupTrialGateApplies, trialExhaustionCause, type TrialExhaustionCause } from "@/lib/trial";

export { signupTrialGateApplies };

export interface TrialGateUser {
  id: string;
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  role: string | null;
  /** users.trial_restarted_at: the latest admin fresh trial (NULL = never). */
  trialRestartedAt: Date | null;
}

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
 * trial_exhausted): a trialing account past its time or minutes, or a paused
 * one. Admins are exempt. Reads call durations only for a trialing / paused
 * non-admin account, exactly as the inbound handler always did.
 * `cause` names the condition that refused (lib/trial.ts
 * trialExhaustionCause); the inbound handler ignores it (its 403 and event
 * are unchanged), agentState maps it to its reason.
 */
export async function inboundTrialRefusal(
  user: TrialGateUser,
): Promise<{ trialSecondsUsed: number; cause: TrialExhaustionCause } | null> {
  if (!signupTrialGateApplies(user)) return null;
  const trialSecondsUsed = await signupTrialSecondsUsed(user);
  const cause = trialExhaustionCause({
    subscriptionStatus: user.subscriptionStatus,
    trialEndsAt: user.trialEndsAt,
    trialSecondsUsed,
    role: user.role,
  });
  return cause ? { trialSecondsUsed, cause } : null;
}
