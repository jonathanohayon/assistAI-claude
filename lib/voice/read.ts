// ONE reader for every stored voice (agent_configs / outbound_agents /
// connectors .voice_config). Pure, apart from the fail-soft event sink.
//
// A stored voice is contract v1 or v2 (tamara-voice ≥ 0.4.0). Every consumer
// keeps its v1 `Voice`:
//   - a v1 row: exactly today's path (the web's own parseVoice), so the v1
//     view is byte-identical by construction; its v2 reading is voiceV1ToV2;
//   - a v2 row: parseVoiceV2 (strict), the v1 view = toVoiceV1.
// FAIL SOFT: an unreadable row, a future version, or any throw inside the
// module → today's behaviour (the web's parseVoice: a v2 / future row is
// then refused and the consumer falls back exactly as before) plus ONE
// `voice_contract_fallback` event (the version and the reason only; never
// the voice's content). NULL (never written) is not an anomaly: no event.

import { parseVoiceV2, toVoiceV1, voiceV1ToV2, type VoiceV2 } from "tamara-voice";
import { callStyle, languageInstructions } from "tamara-voice/engine";

import { parseVoice, type Voice } from "@/lib/voice/contract";

export type { VoiceV2 };

/**
 * v1 = the view every consumer uses (null = absent or unreadable: the
 * consumer's own fallback); v2 = the same voice read as v2; version = the
 * contract the row was READ as (0 = absent / unreadable).
 */
export type StoredVoiceRead = { version: 0 | 1 | 2; v1: Voice | null; v2: VoiceV2 | null };

/** The module functions this app calls, held here so a test can make each one throw. */
export const voiceModule = { parseVoiceV2, toVoiceV1, voiceV1ToV2, callStyle, languageInstructions };

export type VoiceContractFallbackReason = "unreadable" | "future_version" | "module_threw" | "stored_mismatch";

/** The stored row a voice was read from: its kind and id (the dedup identity), and its account. */
export type StoredVoiceRow = { kind: "agent_config" | "outbound_agent" | "connector"; id: string | null; userId: string | null };

/** A row's identity from any row object (its `id` / `userId` when they are strings). */
export function storedVoiceRow(kind: StoredVoiceRow["kind"], r: unknown, ids: { id?: string | null; userId?: string | null } = {}): StoredVoiceRow {
  const o = r && typeof r === "object" ? (r as { id?: unknown; userId?: unknown }) : {};
  const str = (x: unknown) => (typeof x === "string" && x ? x : null);
  return { kind, id: ids.id ?? str(o.id), userId: ids.userId ?? str(o.userId) };
}

export type VoiceContractFallback = {
  reason: VoiceContractFallbackReason;
  /** The stored `version` when it is a number, else null. */
  version: number | null;
  /** Which reader fell back (a fixed code label, e.g. "connector_route"). */
  where: string;
  /** The row read, when the reader knows it (the once-a-day dedup identity). */
  row?: StoredVoiceRow;
};

export const VOICE_CONTRACT_FALLBACK_EVENT = "voice_contract_fallback";

/**
 * Default sink: the events row, at most once per (row, reason) per UTC day
 * (lib/voice/fallback-event.ts). Fire-and-forget: never awaited, never throws.
 */
function logFallback(e: VoiceContractFallback): void {
  void (async () => {
    try {
      const { recordVoiceContractFallback } = await import("@/lib/voice/fallback-event");
      await recordVoiceContractFallback(e);
    } catch {
      // Fail-open: the event never changes nor fails the caller.
    }
  })();
}

let sink: (e: VoiceContractFallback) => void = logFallback;

/** Tests: replace the sink; returns the function that restores the previous one. */
export function setVoiceContractFallbackSink(next: (e: VoiceContractFallback) => void): () => void {
  const prev = sink;
  sink = next;
  return () => {
    sink = prev;
  };
}

/** Records one fallback. Never throws. */
export function reportVoiceContractFallback(e: VoiceContractFallback): void {
  try {
    sink(e);
  } catch {
    // A failing sink never reaches the caller.
  }
}

/** The stored `version` when it is a number (the event carries nothing else from the row). */
export function storedVersion(raw: unknown): number | null {
  const v = raw && typeof raw === "object" ? (raw as { version?: unknown }).version : undefined;
  return typeof v === "number" ? v : null;
}

const NONE: StoredVoiceRead = { version: 0, v1: null, v2: null };

/** Today's v1 reading (the web's parseVoice). */
function todayV1(raw: unknown): Voice | null {
  const r = parseVoice(raw);
  return r.ok ? r.value : null;
}

/** The stored voice as v1 + v2. Never throws. See the top of this file. */
export function readStoredVoice(raw: unknown, where: string, row?: StoredVoiceRow): StoredVoiceRead {
  const report = (reason: VoiceContractFallbackReason, version: number | null) =>
    reportVoiceContractFallback({ reason, version, where, ...(row ? { row } : {}) });
  if (raw === null || raw === undefined) return NONE;
  const version = storedVersion(raw);
  if (version === 1) {
    const v1 = todayV1(raw);
    if (!v1) {
      report("unreadable", version);
      return NONE;
    }
    try {
      return { version: 1, v1, v2: voiceModule.voiceV1ToV2(v1) };
    } catch {
      report("module_threw", version);
      return { version: 1, v1, v2: null };
    }
  }
  let reason: VoiceContractFallbackReason;
  try {
    const r = voiceModule.parseVoiceV2(raw);
    if (r.ok && version === 2) return { version: 2, v1: voiceModule.toVoiceV1(r.value), v2: r.value };
    reason = version !== null && version > 2 ? "future_version" : "unreadable";
  } catch {
    reason = "module_threw";
  }
  report(reason, version);
  const v1 = todayV1(raw);
  return v1 ? { version: 1, v1, v2: null } : NONE;
}

/** A readable v2 row: a v1 write path must never rewrite it (it would drop its v2 keys). */
export function isStoredV2(read: StoredVoiceRead): read is StoredVoiceRead & { version: 2; v1: Voice; v2: VoiceV2 } {
  return read.version === 2 && read.v1 !== null && read.v2 !== null;
}
