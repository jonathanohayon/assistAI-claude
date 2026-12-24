// Are this account's incoming calls refused right now, and why? SERVER-ONLY,
// for the pages (vox « Mes agents », the agent page, the side menu). NO RULE
// OF ITS OWN: the very gate the calls go through
// (lib/agent/session-config/trial-gate.ts inboundTrialRefusal, with the
// account's site), so the page and the phone cannot disagree. Read on every
// request: an account accepted again is back to its normal state by itself.
// A read error THROWS; the pages then change nothing (they fail open).
import { loadAccountSite } from "@/lib/account-site-load";
import { inboundTrialRefusal, type InboundRefusalCause, type TrialGateUser } from "@/lib/agent/session-config/trial-gate";
import { LIVE_CALL_ME_GATE_DEPS } from "@/lib/call-me-gate";
import type { CallsPausedCause } from "@/lib/calls-paused-kind";

/** The gate's cause → what a page says: a trial over (its time, or paused), its minutes used up, a subscription past its grace. */
export function callsPausedCause(cause: InboundRefusalCause | null | undefined): CallsPausedCause | null {
  if (!cause) return null;
  if (cause === "expired" || cause === "minutes") return cause;
  return "trial";
}

export type CallsPausedDeps = {
  loadUser: (userId: string) => Promise<TrialGateUser | null>;
  countSeconds: (user: TrialGateUser) => Promise<number>;
};

export const LIVE_CALLS_PAUSED_DEPS: CallsPausedDeps = {
  loadUser: async (userId) => {
    const [user, site] = await Promise.all([LIVE_CALL_ME_GATE_DEPS.loadUser(userId), loadAccountSite(userId)]);
    return user ? { ...user, site } : null;
  },
  countSeconds: LIVE_CALL_ME_GATE_DEPS.countSeconds,
};

/** null = the calls are taken (or there is no such account). */
export async function accountCallsPaused(userId: string, deps: CallsPausedDeps = LIVE_CALLS_PAUSED_DEPS, now: Date = new Date()): Promise<CallsPausedCause | null> {
  const user = await deps.loadUser(userId);
  return user ? callsPausedCause((await inboundTrialRefusal(user, now, deps.countSeconds))?.cause) : null;
}
