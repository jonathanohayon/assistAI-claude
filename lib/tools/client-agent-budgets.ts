// The time the worker gives a customer's agent to answer ONE question, per
// connector mode. The ONE web copy of these numbers: the connector test
// (lib/tools/client-agent-test.ts) times out at the connector mode's budget,
// so an agent that passes the test also answers in time on a real call.
// Pure constants, no import: safe in client bundles too.
//
// The worker isn't importable from web: these MIRROR its constants (repo
// assistAI-claude-agent), pinned by scripts/tests/client-agent-budgets.test.ts.
//   lead   (Tamara leads, the agent is her tool)
//          src/client-agent.ts:25 CLIENT_AGENT_BUDGET_MS = 2500
//   voice  (Tamara lends her voice, the agent answers every turn)
//          src/brain-mode.ts:44 CLIENT_AGENT_VOICE_BUDGET_MS = TURN_BUDGET_MS
//          (src/agent-webhook.ts:29 TURN_BUDGET_MS = 2000)
// Change one here only together with the worker.

export type ClientAgentBudgetMode = "lead" | "voice";

export const CLIENT_AGENT_BUDGET_MS: Readonly<Record<ClientAgentBudgetMode, number>> = Object.freeze({
  lead: 2500,
  voice: 2000,
});

/** The budget of a mode; anything that isn't "voice" is the lead budget. */
export function clientAgentBudgetMs(mode: string | null | undefined): number {
  return mode === "voice" ? CLIENT_AGENT_BUDGET_MS.voice : CLIENT_AGENT_BUDGET_MS.lead;
}

/** The mode a stored / posted value stands for ("voice", else "lead"). */
export function clientAgentBudgetMode(mode: string | null | undefined): ClientAgentBudgetMode {
  return mode === "voice" ? "voice" : "lead";
}
