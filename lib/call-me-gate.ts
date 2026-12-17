// Call-me's account gate: refuse BEFORE dialling the owner when the agent
// would refuse the call anyway. SERVER-ONLY. ONE source: the inbound gate
// (lib/agent/session-config/trial-gate.ts inboundTrialRefusal), the very rule
// the call-me session's config is refused on, so the owner's phone never
// rings for a call that would be dropped:
//   - an ended / paused trial or a trial out of minutes → "trial_exhausted";
//   - an expired subscription past its grace (lib/expired-grace.ts), or
//     expired without paid_until → "subscription_expired";
//   - admins, paid accounts, a running trial, an expired account within its
//     grace → null (dial as before).

import { eq } from "drizzle-orm";

import { inboundTrialRefusal, signupTrialSecondsUsed, type TrialGateUser } from "@/lib/agent/session-config/trial-gate";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { SUBSCRIPTION_EXPIRED } from "@/lib/expired-grace-gate";

export type CallMeAccountRefusal = "trial_exhausted" | typeof SUBSCRIPTION_EXPIRED;

export type CallMeGateDeps = {
  /** The account's gate fields (one primary-key read); null = no such account. */
  loadUser: (userId: string) => Promise<TrialGateUser | null>;
  /** The trial count the inbound gate reads (signupTrialSecondsUsed). */
  countSeconds: (user: TrialGateUser) => Promise<number>;
};

export const LIVE_CALL_ME_GATE_DEPS: CallMeGateDeps = {
  loadUser: async (userId) => {
    const [u] = await db
      .select({
        id: users.id,
        subscriptionStatus: users.subscriptionStatus,
        trialEndsAt: users.trialEndsAt,
        role: users.role,
        trialRestartedAt: users.trialRestartedAt,
        paidUntil: users.paidUntil,
        // No users.site read (the sites rule: scripts/tests/sites.test.ts's reviewed readers only):
        // call-me is reception-only (the route's receptionOnlyRefusal runs
        // first), and an absent site reads as reception in the trial rule.
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return u ?? null;
  },
  countSeconds: signupTrialSecondsUsed,
};

/** null = dial; otherwise the route's 403 error code. An unknown account → null (the route's own reads refuse it). */
export async function callMeAccountRefusal(
  userId: string,
  deps: CallMeGateDeps = LIVE_CALL_ME_GATE_DEPS,
  now: Date = new Date(),
): Promise<CallMeAccountRefusal | null> {
  const user = await deps.loadUser(userId);
  if (!user) return null;
  const refusal = await inboundTrialRefusal(user, now, deps.countSeconds);
  if (!refusal) return null;
  return refusal.cause === "expired" ? SUBSCRIPTION_EXPIRED : "trial_exhausted";
}
