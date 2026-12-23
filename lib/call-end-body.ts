// Parsing of the worker's POST /api/calls/end body, kept pure so it is
// unit-tested (scripts/tests/call-end-body.test.ts).

import { parseCallId } from "./call-id";
import { productForCall } from "./call-product";
import { parseAgentFailure, type AgentFailureCode } from "./connectors/agent-alert";
import { parseUnconfirmedWrites, type UnconfirmedWrite } from "./owner-recap/unconfirmed-lines";
import { parseTurnMetrics, type StoredTurnMetrics, type TurnMetricsMismatch } from "./calls/turn-metrics";

export type TranscriptEntry = { role: "user" | "assistant"; text: string };

export interface CallEndInput {
  fromNumber: string;
  /** Dialed number (SIP path); routes the call to its tenant. */
  toNumber: string;
  /** Web LiveTest path: tenant user id, takes priority over toNumber. */
  userId: string;
  /** 'whatsapp': the 24h service window is open, so the client recap is sent
   *  free-form in the same thread instead of a template. */
  channel: "pstn" | "whatsapp";
  transcript: TranscriptEntry[];
  durationSeconds: number;
  /** Engine that took the call and its model (worker >= 2026-11-03), else null. */
  realtimeProvider: "openai" | "gemini" | "xai" | "openai_live" | null;
  realtimeModel: string | null;
  /** LiveKit room name (lib/call-id.ts); null for older workers. */
  callId: string | null;
  /**
   * B3, optional (worker >= B3): whether the client's agent was actually
   * reached during the call. Strict: a boolean, else null (absent, or any
   * other type: never an error).
   */
  clientAgentReached: boolean | null;
  /**
   * Optional (no worker sends it yet): why the client's agent failed in this
   * call, `clientAgentFailure: { code }` (lib/connectors/agent-alert.ts
   * AGENT_FAILURE_CODES). Strict; absent / anything else = null.
   */
  clientAgentFailure: AgentFailureCode | null;
  /**
   * B3, optional: the signed connector route token session-config served,
   * echoed back as received (verified later, lib/connectors/call-attribution.ts).
   * undefined when absent.
   */
  connectorRoute: unknown;
  /**
   * Optional (worker >= turn metrics v1): the per-turn response times, from
   * `turnMetrics` (kind "agent") or `latencyMetrics` (kind "latency"),
   * strictly parsed with p50 / max recomputed (lib/calls/turn-metrics.ts).
   * null = absent or invalid (never an error).
   */
  turnMetrics: StoredTurnMetrics | null;
  /** The worker's p50 / max differed from the recomputed ones (numbers only), else null. */
  turnMetricsMismatch: TurnMetricsMismatch | null;
  /**
   * Optional: a TEST session (lib/calls/is-test.ts). Strict: only the boolean
   * `true` marks it; absent, false or any other value = a real call (false).
   */
  isTest: boolean;
  /**
   * Optional: writes whose outcome the worker could not establish, for the
   * owner recap's line (contract: lib/owner-recap/unconfirmed-lines.ts).
   * Strict; absent / invalid = [] (today's behaviour).
   */
  unconfirmedWrites: UnconfirmedWrite[];
  /**
   * Optional (#671): a call OpenAI GPT-Live served. It has no truncation on
   * barge-in, so what Tamara « said » may not have been heard: the recap states
   * only what the CALLER said (lib/summarize.ts recapTranscript). Strict: only
   * the boolean `true`; the stored transcript stays whole.
   */
  recapCallerOnly: boolean;
}

export function parseCallEndBody(raw: unknown): CallEndInput {
  const b = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    fromNumber: str(b.fromNumber),
    toNumber: str(b.toNumber),
    userId: str(b.userId),
    channel: b.channel === "whatsapp" ? "whatsapp" : "pstn",
    transcript: Array.isArray(b.transcript) ? (b.transcript as TranscriptEntry[]) : [],
    // Persisted for billing usage charts: integer >= 0, 0 when missing/invalid.
    durationSeconds: Math.max(0, Math.round(Number(b.durationSeconds)) || 0),
    realtimeProvider:
      b.realtimeProvider === "openai" || b.realtimeProvider === "gemini" || b.realtimeProvider === "xai" || b.realtimeProvider === "openai_live"
        ? b.realtimeProvider
        : null,
    realtimeModel: str(b.realtimeModel).slice(0, 80) || null,
    callId: parseCallId(b.callId),
    clientAgentReached: typeof b.clientAgentReached === "boolean" ? b.clientAgentReached : null,
    clientAgentFailure: parseAgentFailure(b.clientAgentFailure),
    connectorRoute: b.connectorRoute,
    ...turnMetricsOf(b),
    isTest: b.isTest === true,
    unconfirmedWrites: parseUnconfirmedWrites(b.unconfirmedWrites),
    recapCallerOnly: b.recapCallerOnly === true,
  };
}

function turnMetricsOf(b: Record<string, unknown>) {
  const { value, mismatch } = parseTurnMetrics(b.turnMetrics, b.latencyMetrics);
  return { turnMetrics: value, turnMetricsMismatch: mismatch };
}

/** Values of the calls row inserted at call end. `toNumber` is stored as
 *  parsed (trimmed, not otherwise normalised), exactly like `fromNumber`;
 *  '' when the worker sent none (web LiveTest, older workers). */
export function callInsertValues(input: CallEndInput, userId: string, callId: string | null) {
  return {
    userId,
    fromNumber: input.fromNumber,
    toNumber: input.toNumber,
    transcript: input.transcript,
    summary: "",
    durationSeconds: input.durationSeconds,
    realtimeProvider: input.realtimeProvider,
    realtimeModel: input.realtimeModel,
    callId: callId ?? "",
    // Only the channel today (lib/call-product.ts): NULL = reception.
    product: productForCall({ channel: input.channel }),
    // B3: only when the worker reported it; absent = the column's NULL default
    // (the inserted values are then exactly today's).
    ...(input.clientAgentReached !== null ? { clientAgentReached: input.clientAgentReached } : {}),
    // Turn metrics: only when reported and valid; absent = the column's NULL
    // default (the inserted values are then exactly today's).
    ...(input.turnMetrics !== null ? { turnMetrics: input.turnMetrics } : {}),
  };
}

/**
 * Values of the calls row of a TEST session (isTest): the real call's values
 * (duration, engine, product, connector reach, turn metrics) with
 * is_test = true and an EMPTY transcript (none is ever written for a test;
 * the summary is already ''). Real calls use callInsertValues, unchanged.
 */
export function testCallInsertValues(input: CallEndInput, userId: string, callId: string | null) {
  return { ...callInsertValues(input, userId, callId), transcript: [], isTest: true as const };
}
