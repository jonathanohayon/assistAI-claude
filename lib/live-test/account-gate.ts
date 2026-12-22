// The browser tests' account gate: refuse BEFORE counting or minting when the
// session's config would be refused anyway (the worker then hangs up at once
// and the screen could only say « try again », which can never work).
// SERVER-ONLY. NO RULE OF ITS OWN: it asks the gates the calls use.
//   - an inbound test (the vox microphone test, the reception's live test):
//     lib/call-me-gate.ts callMeAccountRefusal, i.e. the inbound config's
//     inboundTrialRefusal, with the account's site (a leads account has no
//     account trial);
//   - an OUTBOUND agent's test: lib/expired-grace-gate.ts expiredGraceRefused,
//     the outbound test config's own gate (it never refuses on the trial).
// Codes (fixed, no account data):
//   trial_ended           the trial is over (time, minutes, or paused)
//   trial_not_started     paused because the trial could not start yet (a
//                         DEFERRED trial, lib/trial-history.ts): « ended »
//                         would be false for it
//   subscription_expired  a paid period over, past its grace
// A read error THROWS (as every other read of these routes): the browser then
// shows its generic sentence, never a wrong cause.

import { loadAccountSite } from "@/lib/account-site-load";
import { callMeAccountRefusal, LIVE_CALL_ME_GATE_DEPS } from "@/lib/call-me-gate";
import { expiredGraceRefused, SUBSCRIPTION_EXPIRED } from "@/lib/expired-grace-gate";
import type { TestAccountError } from "@/lib/live-test/policy";
import { trialStateFor } from "@/lib/trial-history";

export type TestAccountGateDeps = {
  /** The inbound calls' gate for this account; null = served. */
  inbound(userId: string): Promise<"trial_exhausted" | typeof SUBSCRIPTION_EXPIRED | null>;
  /** The outbound test config's gate; true = refused. */
  outboundExpired(userId: string): Promise<boolean>;
  /** The trial is deferred (never started). Asked only for a refused trial. */
  trialDeferred(userId: string): Promise<boolean>;
};

export const LIVE_TEST_ACCOUNT_GATE_DEPS: TestAccountGateDeps = {
  inbound: (userId) =>
    callMeAccountRefusal(userId, {
      ...LIVE_CALL_ME_GATE_DEPS,
      loadUser: async (id) => {
        const [user, site] = await Promise.all([LIVE_CALL_ME_GATE_DEPS.loadUser(id), loadAccountSite(id)]);
        return user ? { ...user, site } : null;
      },
    }),
  outboundExpired: (userId) => expiredGraceRefused(userId),
  trialDeferred: async (userId) => (await trialStateFor(userId)).deferred !== null,
};

/** null = the test may start; otherwise the route's 403 code. */
export async function testAccountRefusal(
  userId: string,
  kind: "inbound" | "outbound",
  deps: TestAccountGateDeps = LIVE_TEST_ACCOUNT_GATE_DEPS,
): Promise<TestAccountError | null> {
  if (kind === "outbound") return (await deps.outboundExpired(userId)) ? SUBSCRIPTION_EXPIRED : null;
  const refusal = await deps.inbound(userId);
  if (refusal === null || refusal === SUBSCRIPTION_EXPIRED) return refusal;
  return (await deps.trialDeferred(userId)) ? "trial_not_started" : "trial_ended";
}
