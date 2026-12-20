// Storing `voice` with the agent (V5, write-alongside). Pure.
//
// - agent_configs.voice_config / outbound_agents.voice_config hold the Voice
//   contract (NULL = never written: derived from the legacy columns).
// - EVERY reader still uses the legacy columns (switching readers is a
//   separate PR, released with worker V2). So:
//     · a `voiceConfig` write ALSO writes the legacy columns it maps to;
//     · a legacy write ALSO refreshes the stored voice.
// - A request carrying both `voiceConfig` and legacy voice fields is refused
//   (ambiguous): 400 voice_config_conflict.
// - Admin-only paths (engine, model, provider-specific settings — their names
//   expose a provider) can't be changed by a tenant: 403 admin_only.

import {
  fromInboundColumns,
  fromOutboundColumns,
  type InboundVoiceColumns,
  type OutboundVoiceColumns,
} from "@/lib/voice/adapters";
import { mergeVoice, STYLE_SELECTOR_TENANT_VISIBLE, type Voice } from "@/lib/voice/contract";
import { isStoredV2, readStoredVoice, storedVoiceRow, type StoredVoiceRow } from "@/lib/voice/read";
import { refusalFields } from "@/lib/api/refusal";
import { toEngineSettings } from "@/lib/voice/engine";
import { GPT_LIVE_STORED, type RealtimeProvider, type StoredRealtimeProvider } from "@/lib/realtime-provider";
import { refuseUngatedEngine, UNGATED_ENGINE_FIELD } from "@/lib/voice/ungated-engine";
import { isDefaultOpenaiModel, servedModelForRetiring } from "@/lib/openai-latest-model";
import type { VoiceProfile } from "@/lib/voice-profile";
import { clamp10, uiFromSpeed, type AgentPersonality } from "@/lib/voice-tuning";

/** Legacy body fields that conflict with a `voiceConfig` in the same request. */
export const LEGACY_INBOUND_VOICE_FIELDS = [
  "voice",
  "speed",
  "temperature",
  "model",
  "realtimeProvider",
  "voiceProfile",
  "noiseReductionLevel",
] as const;
export const LEGACY_OUTBOUND_VOICE_FIELDS = ["voice", "personality", "noiseReductionLevel"] as const;

/** Paths only an admin may change (provider names / engine choice). */
export const VOICE_ADMIN_ONLY_PATHS = [
  "engine",
  "advanced.model",
  "advanced.voiceOverrides",
  "advanced.openaiTurnMode",
  "advanced.openaiEagerness",
  "advanced.openaiNoiseReduction",
  "advanced.openaiReasoning",
  "advanced.grokReasoning",
] as const;

const get = (v: Voice, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), v);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function conflictingFields(body: Record<string, unknown>, legacy: readonly string[]): string[] {
  return "voiceConfig" in body ? legacy.filter((f) => f in body) : [];
}

export type VoiceWrite =
  | { ok: true; voice: Voice }
  | { ok: false; status: 400 | 403 | 409; error: string; fields?: string[] };

/**
 * A v1 write path over a stored v2 voice (no write produces v2 yet: M2).
 * The v1 result would DROP the v2 keys (warmth, emotion, language, kept
 * preset markers), so: a write that changes nothing → keep the stored v2
 * voice as it is ("keep"); any change → refused, 409 voice_v2_stored,
 * nothing written ("refuse"). A v1 / absent / unreadable row → "v1" (today's path).
 */
export const VOICE_V2_STORED_ERROR = "voice_v2_stored";
export function v1WriteOverStored(stored: unknown, where: string, next: Voice, row?: StoredVoiceRow): "v1" | "keep" | "refuse" {
  const read = readStoredVoice(stored, where, row);
  if (!isStoredV2(read)) return "v1";
  return same(read.v1, next) ? "keep" : "refuse";
}

/**
 * Partial `voiceConfig` patch onto the current voice, with the admin gate and
 * the GPT-Live gate (lib/voice/ungated-engine.ts: a NEW "openai_live" engine
 * while GPT_LIVE_SERVED is off → 400 invalid_voice_config ["voice.engine"]).
 * `storedEngine`: the engine stored outside `current` (the reception's #671
 * realtime_provider column), so a stored GPT-Live re-saved is not new.
 */
export function planVoiceWrite(
  current: Voice,
  patch: unknown,
  isAdmin: boolean,
  opts: { storedEngine?: string | null; env?: Record<string, string | undefined> } = {},
): VoiceWrite {
  const merged = mergeVoice(current, patch);
  if (!merged.ok) return { ok: false, status: 400, error: "invalid_voice_config", fields: isAdmin ? [merged.error] : refusalFields([merged.error], "tenant") };
  if (!isAdmin) {
    // Gates fire only when the tenant CHANGES a gated value: saving other
    // fields under an admin-set value is fine.
    const changed: string[] = VOICE_ADMIN_ONLY_PATHS.filter((p) => !same(get(current, p), get(merged.value, p)));
    // Styles stay admin-only until Jonathan has listened (V6).
    if (!STYLE_SELECTOR_TENANT_VISIBLE && merged.value.style !== current.style) changed.push("style");
    if (changed.length) return { ok: false, status: 403, error: "admin_only", fields: refusalFields(changed, "tenant") };
  }
  const before = opts.storedEngine === GPT_LIVE_STORED ? GPT_LIVE_STORED : current.engine;
  if (refuseUngatedEngine(before, merged.value.engine, opts.env)) {
    return { ok: false, status: 400, error: "invalid_voice_config", fields: refusalFields([UNGATED_ENGINE_FIELD], isAdmin ? "admin" : "tenant") };
  }
  return { ok: true, voice: merged.value };
}

/** The stored voice if valid, else derived from the legacy columns. */
export function currentInboundVoice(stored: unknown, row: InboundVoiceColumns): Voice {
  return readStoredVoice(stored, "inbound_current", storedVoiceRow("agent_config", row)).v1 ?? fromInboundColumns(row);
}
export function currentOutboundVoice(stored: unknown, row: OutboundVoiceColumns): Voice {
  return readStoredVoice(stored, "outbound_current", storedVoiceRow("outbound_agent", row)).v1 ?? fromOutboundColumns(row);
}

// ── voice → legacy columns (a voiceConfig write) ───────────────────────

export interface InboundLegacyColumns {
  voice: string;
  model: string;
  speed: number;
  realtimeProvider: StoredRealtimeProvider | null;
  voiceProfile: VoiceProfile;
  noiseReductionLevel: number;
}

/**
 * Inbound columns are a full image of the voice except `style` (not stored
 * in legacy columns): fromInboundColumns(result) gives the voice back.
 */
export function inboundColumnsFromVoice(v: Voice, currentModel: string): InboundLegacyColumns {
  // Base values only: the style is applied when serving, never stored twice.
  const e = toEngineSettings(v, { defaultModel: currentModel, applyStyle: false });
  return {
    voice: e.voice,
    model: e.model,
    speed: e.speed,
    // "openai_live" is stored as is: the #671 GPT-Live value of this column
    // (served "openai" while GPT_LIVE_SERVED is off: lib/agent/inbound-served-engine.ts).
    realtimeProvider: v.engine === "auto" ? null : v.engine,
    voiceProfile: e.voiceProfile,
    noiseReductionLevel: e.noiseReductionLevel,
  };
}

export interface OutboundLegacyColumns {
  voice: string;
  personality: AgentPersonality;
  noiseReductionLevel: number;
}

/**
 * Outbound legacy columns only hold voice, a 1–10 speed slider and the noise
 * level. Engine, profile and style live in voice_config only (served once
 * readers switch); the speed is rounded to the nearest slider step.
 */
export function outboundColumnsFromVoice(
  v: Voice,
  currentPersonality: AgentPersonality | null | undefined,
): OutboundLegacyColumns {
  return {
    voice: v.voiceId,
    personality: { ...(currentPersonality ?? {}), vitesse: clamp10(uiFromSpeed(v.advanced.speed ?? 1)) },
    noiseReductionLevel: v.noiseReduction,
  };
}

// ── legacy columns → stored voice (a legacy write) ─────────────────────

/** After a legacy inbound write: the voice re-derived, the stored style kept. */
export function inboundVoiceAfterLegacyWrite(stored: unknown, row: InboundVoiceColumns): Voice {
  const derived = fromInboundColumns(row);
  const s = readStoredVoice(stored, "inbound_after_legacy", storedVoiceRow("agent_config", row)).v1;
  return s ? { ...derived, style: s.style } : derived;
}

/**
 * After a legacy outbound write: only what the columns hold is refreshed
 * (voice, speed, noise); engine, profile and style stored in voice_config stay.
 */
export function outboundVoiceAfterLegacyWrite(stored: unknown, row: OutboundVoiceColumns): Voice {
  const derived = fromOutboundColumns(row);
  const s = readStoredVoice(stored, "outbound_after_legacy", storedVoiceRow("outbound_agent", row)).v1;
  if (!s) return derived;
  return {
    ...s,
    voiceId: derived.voiceId,
    noiseReduction: derived.noiseReduction,
    advanced: { ...s.advanced, speed: derived.advanced.speed },
  };
}

// ── What a viewer may see ───────────────────────────────────────────────

/** Voice as returned to a tenant: admin-only paths removed (no provider trace). */
export type VoiceForTenant = Omit<Voice, "engine" | "advanced"> & {
  advanced: Omit<
    Voice["advanced"],
    "model" | "voiceOverrides" | "openaiTurnMode" | "openaiEagerness" | "openaiNoiseReduction" | "openaiReasoning" | "grokReasoning"
  >;
};

/**
 * Voice as returned to an ADMIN: the full voice, plus `advanced.servedModel`
 * ONLY when the stored OpenAI model is a retiring realtime id the call maps to
 * another model (servedModelForRetiring, the call's own servedOpenaiModel).
 * Display only: never written back (voicePatch sends changed keys only).
 */
export type VoiceForAdmin = Voice & { advanced: Voice["advanced"] & { servedModel?: string } };

export function voiceForViewer(v: Voice, isAdmin: boolean): VoiceForAdmin | VoiceForTenant {
  // An admin sees OpenAI's default as null (tamara-voice isDefaultOpenaiModel:
  // the legacy column default is "the default", served as the latest offered
  // model): the admin picker shows "OpenAI (latest model, default)", never a
  // model id that would silently run another one.
  if (isAdmin) {
    if (v.advanced.model !== null && isDefaultOpenaiModel(v.advanced.model)) return { ...v, advanced: { ...v.advanced, model: null } };
    // A stored retiring realtime id on OpenAI: the stored id stays as stored,
    // the model the call serves rides next to it (« stored · served »).
    const served = v.engine === "auto" || v.engine === "openai" ? servedModelForRetiring(v.advanced.model) : null;
    return served !== null ? { ...v, advanced: { ...v.advanced, servedModel: served } } : v;
  }
  const { engine: _e, advanced, ...rest } = v;
  void _e;
  const {
    model: _m,
    voiceOverrides: _vo,
    openaiTurnMode: _t,
    openaiEagerness: _ea,
    openaiNoiseReduction: _n,
    openaiReasoning: _r,
    grokReasoning: _g,
    ...adv
  } = advanced;
  void [_m, _vo, _t, _ea, _n, _r, _g];
  return { ...rest, advanced: adv };
}
