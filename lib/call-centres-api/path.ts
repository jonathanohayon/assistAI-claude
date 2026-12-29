// The four steps of an account of the call-centres app, and what opens what.
// Pure. The agent and its test are the account's; the contacts and the launch
// are the newest campaign's.

import type { Limits } from "./limits";

type LockReason = "agent_missing" | "trial_ended" | "minutes_used" | "activation_needed";
type Step<Name extends string> = { step: Name; state: "done" | "open" | "recommended" } | { step: Name; state: "locked"; reason: LockReason };

export type Path = {
  /** null = the account has no campaign yet. */
  campaignId: string | null;
  steps: [Step<"agent">, Step<"test_call">, Step<"leads">, Step<"launch">];
};

/** The newest campaign. `hasLeads`: it holds someone to call, or already called. */
export type PathCampaign = { id: string; launched: boolean; hasLeads: boolean } | null;

export function pathOf(agentSaved: boolean, limits: Pick<Limits, "agentTestConnected" | "trial" | "minutes">, campaign: PathCampaign): Path {
  const locked = <Name extends string>(step: Name, reason: LockReason): Step<Name> => ({ step, state: "locked", reason });

  // Nothing waits for the test in a trial: it is recommended until one
  // connected, and locked when none can be given.
  const test: Step<"test_call"> = !agentSaved
    ? locked("test_call", "agent_missing")
    : limits.agentTestConnected
      ? { step: "test_call", state: "done" }
      : limits.trial.state === "ended_by_days"
        ? locked("test_call", "trial_ended")
        : limits.minutes.leftSeconds === 0
          ? locked("test_call", "minutes_used")
          : { step: "test_call", state: "recommended" };

  return {
    campaignId: campaign?.id ?? null,
    steps: [
      { step: "agent", state: agentSaved ? "done" : "open" },
      test,
      agentSaved ? { step: "leads", state: campaign?.hasLeads ? "done" : "open" } : locked("leads", "agent_missing"),
      // A trial launches nothing, whatever else is missing; a launch that happened stays done.
      campaign?.launched ? { step: "launch", state: "done" } : locked("launch", "activation_needed"),
    ],
  };
}
