// Client-safe part of the per-turn response times (lib/calls/turn-metrics.ts):
// the method strings shown to the customer verbatim, the limits and the
// stored / served types. ZERO imports (scripts/tests/turn-metrics.test.ts
// guards it), so a client component can import it without pulling server code.

/** How an agent response time is measured (shown to the customer verbatim). */
export const AGENT_METHOD =
  "request sent → answer received (a timeout counts as the time waited), measured by Vox Tamara's server";
/** How a reply time is measured (shown to the customer verbatim). */
export const REPLY_METHOD =
  "end of caller speech → first audio of the customer agent's answer (any phrase said while waiting excluded), measured by Vox Tamara's server";
/** How a first-sound time is measured (shown to the customer verbatim). */
export const FIRST_SOUND_METHOD =
  "end of caller speech → first audio of anything, a phrase said while waiting included, measured by Vox Tamara's server";

// V7: the same three methods in French, for the French customer pages (the
// English ones above are unchanged; the API still sends those).
/** How an agent response time is measured, in French (shown verbatim). */
export const AGENT_METHOD_FR =
  "de l'envoi de la requête à la réponse de votre agent (un délai dépassé compte comme le temps attendu), mesuré par le serveur de Vox Tamara";
/** How a reply time is measured, in French (shown verbatim). */
export const REPLY_METHOD_FR =
  "de la fin de la parole de l'appelant au premier son de la vraie réponse, mesuré par le serveur de Vox Tamara";
/** How a first-sound time is measured, in French (shown verbatim). */
export const FIRST_SOUND_METHOD_FR =
  "de la fin de la parole de l'appelant au premier son, phrase d'attente comprise, mesuré par le serveur de Vox Tamara";

export const MAX_TURNS = 50;
export const MAX_MS = 60_000;
/** t_ms: offset of the turn in the call, capped at 4 h. */
export const MAX_T_MS = 4 * 3_600_000;

export interface AgentTurn {
  t_ms: number;
  agent_ms?: number;
  agentTimedOut?: true;
  agentRetried?: true;
  reply_ms?: number;
  first_sound_ms?: number;
  heldWithFiller?: true;
}
export interface LatencyTurn {
  t_ms: number;
  reply_ms?: number;
  first_sound_ms?: number;
  heldWithFiller?: true;
}

interface CommonSummary {
  v: 1;
  totalTurns: number;
  measuredReplyTurns: number;
  measuredFirstSoundTurns: number;
  unmeasuredReplyTurns: number;
  p50ReplyMs: number | null;
  maxReplyMs: number | null;
  p50FirstSoundMs: number | null;
  maxFirstSoundMs: number | null;
}
export interface StoredAgentMetrics extends CommonSummary {
  kind: "agent";
  /** The mode the call was made in (worker-recorded); absent on older calls or any other value. */
  mode?: "lead" | "voice";
  turns: AgentTurn[];
  measuredAgentTurns: number;
  agentFailedTurns: number;
  agentTimedOutTurns: number;
  turnsWithoutAgent: number;
  callerTurnsDiscarded: number;
  p50AgentMs: number | null;
  maxAgentMs: number | null;
}
export interface StoredLatencyMetrics extends CommonSummary {
  kind: "latency";
  turns: LatencyTurn[];
}
/** The calls.turn_metrics value. */
export type StoredTurnMetrics = StoredAgentMetrics | StoredLatencyMetrics;

/** Summary fields the worker sent vs the ones recomputed here (numbers only). */
export interface TurnMetricsMismatch {
  kind: "agent" | "latency";
  sent: Record<string, number | null>;
  recomputed: Record<string, number | null>;
}

/** One turn of `responseTimes.turns`: a key is present only when it applies. */
export interface CallResponseTurn {
  agentMs?: number;
  replyMs?: number;
  firstSoundMs?: number;
  /** The agent did not answer in time; agentMs = the time waited. */
  agentTimedOut?: true;
  /** The request to the customer's agent was retried. */
  agentRetried?: true;
  /** A phrase was said while waiting for the customer's agent. */
  heldWithFiller?: true;
}

/** GET /api/dashboard/calls/[id] `responseTimes` (lib/calls/contract.ts). */
export interface CallResponseTimes {
  method: { agent: string; reply: string; firstSound: string };
  /**
   * The mode the call was made in (recorded by the worker), null when not
   * recorded (older calls). The turnsWithoutAgent label follows THIS mode,
   * never the connector's current one; null = the neutral label.
   */
  mode: "lead" | "voice" | null;
  totalTurns: number;
  measuredAgentTurns: number;
  measuredReplyTurns: number;
  /** Turns where the agent failed (an error): not measured. */
  agentFailedTurns: number;
  /** Turns whose reply time could not be measured. */
  unmeasuredReplyTurns: number;
  /** Turns where the customer's agent timed out. */
  agentTimedOutTurns: number;
  /** Turns the model answered alone, without the customer's agent (label per connector mode). */
  turnsWithoutAgent: number;
  /** Empty or replaced caller turns, never sent to the agent: NOT the agent's fault (neutral label). */
  callerTurnsDiscarded: number;
  p50AgentMs: number | null;
  maxAgentMs: number | null;
  p50ReplyMs: number | null;
  maxReplyMs: number | null;
  /** heldWithFiller turns with a first-sound figure, the worker's count (p50 / max are over these only). */
  measuredFirstSoundTurns: number;
  /** First audio of anything, a phrase said while waiting included: over heldWithFiller turns only. */
  p50FirstSoundMs: number | null;
  maxFirstSoundMs: number | null;
  /** In call order. */
  turns: CallResponseTurn[];
}

/**
 * GET /api/dashboard/calls list rows `responseSummary`: the detail's
 * responseTimes minus turns, method, the agent / first-sound figures and
 * callerTurnsDiscarded (detail-only). Same null rules (kind "agent" only).
 */
export interface CallResponseSummary {
  mode: "lead" | "voice" | null;
  totalTurns: number;
  measuredReplyTurns: number;
  p50ReplyMs: number | null;
  maxReplyMs: number | null;
  agentFailedTurns: number;
  unmeasuredReplyTurns: number;
  turnsWithoutAgent: number;
}
