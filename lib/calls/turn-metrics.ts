// Per-turn response times reported by the worker in the POST /api/calls/end
// body, stored in calls.turn_metrics (migration 0067) and served to the
// account's call detail (GET /api/dashboard/calls/[id], `responseTimes`).
// Pure: no DB, no network. Unit-tested in scripts/tests/turn-metrics.test.ts.
//
// THE CONTRACT (worker <-> web, v 1, final field list of worker #53). Both
// fields are OPTIONAL; at most one is sent per call:
//   turnMetrics    (calls with a client agent) = { v: 1,
//     turns: [{ t_ms, agent_ms?, agentTimedOut?: true, reply_ms?,
//               first_sound_ms?, heldWithFiller?: true }] (<= 50),
//     totalTurns, measuredAgentTurns, measuredReplyTurns,
//     measuredFirstSoundTurns, agentFailedTurns, unmeasuredReplyTurns,
//     p50AgentMs, maxAgentMs, p50ReplyMs, maxReplyMs,
//     p50FirstSoundMs, maxFirstSoundMs }
//   latencyMetrics (calls without one; analysis only, NEVER shown to the
//     customer) = the same minus the agent fields: turns [{ t_ms, reply_ms?,
//     first_sound_ms?, heldWithFiller?: true }], totalTurns,
//     measuredReplyTurns, measuredFirstSoundTurns, unmeasuredReplyTurns,
//     p50ReplyMs, maxReplyMs, p50FirstSoundMs, maxFirstSoundMs }
// Integer milliseconds in 0-60000 (t_ms: 0 up to the call length, capped at
// 4 h); p50 / max may be null. Per-turn keys: absent = unmeasured / false,
// never null / false. A timed-out turn (agentTimedOut) HAS agent_ms (the time
// waited) and COUNTS in p50 / max; a failed agent turn (an error) has no
// figure and is counted in agentFailedTurns only. first_sound_ms appears ONLY
// on a heldWithFiller turn; p50 / max first sound are over those turns only.
// "The answer" (reply_ms) = the words that come from the customer's agent,
// never a phrase said while waiting.
//
// STRICT: an unknown key, a missing key, a wrong type, a value out of range,
// more than 50 turns, inconsistent counters, or both fields at once ->
// nothing is stored (NULL), never an error. Absent (older workers) -> NULL,
// today's exact row.
// p50 / max are RECOMPUTED here from the kept turns (measured = turns with a
// figure, timed-out ones included; the upper middle for an even count; null
// when none): the worker's summary is checked, never trusted. A difference
// is reported as a mismatch (numbers only) for the route to log. The
// counters are the worker's (they count beyond the 50 kept turns), checked:
// each measured* >= the figures kept, and the sums <= totalTurns.

/** How an agent response time is measured (shown to the customer verbatim). */
export const AGENT_METHOD =
  "request sent → answer received (a timeout counts as the time waited), measured by Vox Tamara's server";
/** How a reply time is measured (shown to the customer verbatim). */
export const REPLY_METHOD =
  "end of caller speech → first audio of the customer agent's answer (any phrase said while waiting excluded), measured by Vox Tamara's server";
/** How a first-sound time is measured (shown to the customer verbatim). */
export const FIRST_SOUND_METHOD =
  "end of caller speech → first audio of anything, a phrase said while waiting included, measured by Vox Tamara's server";

export const MAX_TURNS = 50;
export const MAX_MS = 60_000;
/** t_ms: offset of the turn in the call, capped at 4 h. */
export const MAX_T_MS = 4 * 3_600_000;
/** Turn counters: a 4 h call cannot hold more turns than this. */
const MAX_COUNT = 100_000;

export interface AgentTurn {
  t_ms: number;
  agent_ms?: number;
  agentTimedOut?: true;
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
  turns: AgentTurn[];
  measuredAgentTurns: number;
  agentFailedTurns: number;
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

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const isInt = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const isMs = (v: unknown) => isInt(v, MAX_MS);
const isMsOrNull = (v: unknown) => v === null || isMs(v);
const isTrue = (v: unknown) => v === true;
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** Exactly these keys: every required one present, nothing else. */
const hasExactKeys = (o: Obj, required: readonly string[], optional: readonly string[] = []) =>
  required.every((k) => has(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k));

/** p50 = the upper middle of the sorted values (index floor(n / 2)); null when none. */
export function p50(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
export function max(values: number[]): number | null {
  return values.length === 0 ? null : Math.max(...values);
}

type Kind = "agent" | "latency";
/** Per kind: the optional turn keys (each with its check), the counters, the summary figures. */
const SPEC = {
  agent: {
    turnKeys: { agent_ms: isMs, agentTimedOut: isTrue, reply_ms: isMs, first_sound_ms: isMs, heldWithFiller: isTrue },
    counters: ["totalTurns", "measuredAgentTurns", "measuredReplyTurns", "measuredFirstSoundTurns", "agentFailedTurns", "unmeasuredReplyTurns"],
    summary: ["p50AgentMs", "maxAgentMs", "p50ReplyMs", "maxReplyMs", "p50FirstSoundMs", "maxFirstSoundMs"],
  },
  latency: {
    turnKeys: { reply_ms: isMs, first_sound_ms: isMs, heldWithFiller: isTrue },
    counters: ["totalTurns", "measuredReplyTurns", "measuredFirstSoundTurns", "unmeasuredReplyTurns"],
    summary: ["p50ReplyMs", "maxReplyMs", "p50FirstSoundMs", "maxFirstSoundMs"],
  },
} as const;

function validTurn(t: unknown, kind: Kind): t is Obj {
  const keys = SPEC[kind].turnKeys as Record<string, (v: unknown) => boolean>;
  if (!isObj(t) || !hasExactKeys(t, ["t_ms"], Object.keys(keys)) || !isInt(t.t_ms, MAX_T_MS)) return false;
  for (const [k, ok] of Object.entries(keys)) if (has(t, k) && !ok(t[k])) return false;
  // A timed-out turn carries the time waited; first_sound_ms only on a filler turn.
  if (has(t, "agentTimedOut") && !has(t, "agent_ms")) return false;
  if (has(t, "first_sound_ms") && !has(t, "heldWithFiller")) return false;
  return true;
}

const sameSummary = (a: Record<string, number | null>, b: Record<string, number | null>) =>
  Object.keys(b).every((k) => a[k] === b[k]);

function parseKind(raw: unknown, kind: Kind): { value: StoredTurnMetrics; mismatch: TurnMetricsMismatch | null } | null {
  const spec = SPEC[kind];
  if (!isObj(raw) || !hasExactKeys(raw, ["v", "turns", ...spec.counters, ...spec.summary]) || raw.v !== 1) return null;
  const turns = raw.turns;
  if (!Array.isArray(turns) || turns.length > MAX_TURNS || !turns.every((t) => validTurn(t, kind))) return null;
  if (!spec.counters.every((k) => isInt(raw[k], MAX_COUNT))) return null;
  if (!spec.summary.every((k) => isMsOrNull(raw[k]))) return null;
  const c = raw as Record<string, number>;

  // Copied key by key, in a fixed order: nothing else.
  const clean = turns.map((t) => {
    const out: Obj = { t_ms: t.t_ms };
    for (const k of Object.keys(spec.turnKeys)) if (has(t, k)) out[k] = t[k];
    return out as unknown as AgentTurn;
  });
  const fig = (k: "agent_ms" | "reply_ms") => clean.flatMap((t) => (t[k] === undefined ? [] : [t[k]]));
  // Timed-out turns have agent_ms (the time waited): they count.
  const agent = fig("agent_ms");
  const reply = fig("reply_ms");
  const first = clean.flatMap((t) => (t.heldWithFiller && t.first_sound_ms !== undefined ? [t.first_sound_ms] : []));

  // Counters: the worker's, consistent with the kept turns and totalTurns.
  const total = c.totalTurns;
  if (turns.length > total) return null;
  if (c.measuredReplyTurns < reply.length || c.measuredFirstSoundTurns < first.length) return null;
  if (c.measuredReplyTurns + c.unmeasuredReplyTurns > total || c.measuredFirstSoundTurns > total) return null;
  if (kind === "agent" && (c.measuredAgentTurns < agent.length || c.measuredAgentTurns + c.agentFailedTurns > total))
    return null;

  const recomputed: Record<string, number | null> = {
    ...(kind === "agent" ? { p50AgentMs: p50(agent), maxAgentMs: max(agent) } : {}),
    p50ReplyMs: p50(reply),
    maxReplyMs: max(reply),
    p50FirstSoundMs: p50(first),
    maxFirstSoundMs: max(first),
  };
  const sent = Object.fromEntries(spec.summary.map((k) => [k, raw[k] as number | null]));
  const value = {
    kind,
    v: 1,
    turns: clean,
    ...Object.fromEntries(spec.counters.map((k) => [k, c[k]])),
    ...recomputed,
  } as unknown as StoredTurnMetrics;
  return { value, mismatch: sameSummary(sent, recomputed) ? null : { kind, sent, recomputed } };
}
const parseAgent = (raw: unknown) => parseKind(raw, "agent");
const parseLatency = (raw: unknown) => parseKind(raw, "latency");

/**
 * The calls/end body's `turnMetrics` / `latencyMetrics` -> the value to store
 * (null = store nothing) and the summary mismatch, if any. Never throws.
 */
export function parseTurnMetrics(
  turnMetrics: unknown,
  latencyMetrics: unknown,
): { value: StoredTurnMetrics | null; mismatch: TurnMetricsMismatch | null } {
  const none = { value: null, mismatch: null };
  try {
    // null = absent (a worker serializing an empty optional field).
    const hasAgent = turnMetrics !== undefined && turnMetrics !== null;
    const hasLatency = latencyMetrics !== undefined && latencyMetrics !== null;
    if (hasAgent && hasLatency) return none; // the contract sends one or the other
    if (hasAgent) return parseAgent(turnMetrics) ?? none;
    if (hasLatency) return parseLatency(latencyMetrics) ?? none;
    return none;
  } catch {
    return none;
  }
}

/** A calls.turn_metrics value read back from the DB, re-validated; null when unreadable. */
export function readStoredTurnMetrics(stored: unknown): StoredTurnMetrics | null {
  if (!isObj(stored)) return null;
  const { kind, ...rest } = stored;
  if (kind === "agent") return parseTurnMetrics(rest, undefined).value;
  if (kind === "latency") return parseTurnMetrics(undefined, rest).value;
  return null;
}

/** One turn of `responseTimes.turns`: a key is present only when it applies. */
export interface CallResponseTurn {
  agentMs?: number;
  replyMs?: number;
  firstSoundMs?: number;
  /** The agent did not answer in time; agentMs = the time waited. */
  agentTimedOut?: true;
  /** A phrase was said while waiting for the customer's agent. */
  heldWithFiller?: true;
}

/** GET /api/dashboard/calls/[id] `responseTimes` (lib/calls/contract.ts). */
export interface CallResponseTimes {
  method: { agent: string; reply: string; firstSound: string };
  totalTurns: number;
  measuredAgentTurns: number;
  measuredReplyTurns: number;
  /** Turns where the agent failed (an error): not measured. */
  agentFailedTurns: number;
  /** Turns whose reply time could not be measured. */
  unmeasuredReplyTurns: number;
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
 * The customer-facing response times of a call: ONLY for kind "agent" (a call
 * with a client agent). null for kind "latency" (analysis only, never shown
 * to the customer), for old calls (NULL) and for an unreadable stored value.
 */
export function responseTimesFor(stored: unknown): CallResponseTimes | null {
  const m = readStoredTurnMetrics(stored);
  if (!m || m.kind !== "agent") return null;
  return {
    method: { agent: AGENT_METHOD, reply: REPLY_METHOD, firstSound: FIRST_SOUND_METHOD },
    totalTurns: m.totalTurns,
    measuredAgentTurns: m.measuredAgentTurns,
    measuredReplyTurns: m.measuredReplyTurns,
    agentFailedTurns: m.agentFailedTurns,
    unmeasuredReplyTurns: m.unmeasuredReplyTurns,
    p50AgentMs: m.p50AgentMs,
    maxAgentMs: m.maxAgentMs,
    p50ReplyMs: m.p50ReplyMs,
    maxReplyMs: m.maxReplyMs,
    measuredFirstSoundTurns: m.measuredFirstSoundTurns,
    p50FirstSoundMs: m.p50FirstSoundMs,
    maxFirstSoundMs: m.maxFirstSoundMs,
    turns: m.turns.map((t) => ({
      ...(t.agent_ms !== undefined ? { agentMs: t.agent_ms } : {}),
      ...(t.reply_ms !== undefined ? { replyMs: t.reply_ms } : {}),
      ...(t.first_sound_ms !== undefined ? { firstSoundMs: t.first_sound_ms } : {}),
      ...(t.agentTimedOut ? { agentTimedOut: true as const } : {}),
      ...(t.heldWithFiller ? { heldWithFiller: true as const } : {}),
    })),
  };
}
