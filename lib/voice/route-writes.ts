// Route-side glue for storing `voice` (V5). Pure: builds the column updates;
// the routes do the I/O. See lib/voice/store.ts for the rules.

import { GPT_LIVE, isGptLiveStored } from "@/lib/gpt-live";
import type { InboundVoiceColumns, OutboundVoiceColumns } from "@/lib/voice/adapters";
import {
  conflictingFields,
  currentInboundVoice,
  currentOutboundVoice,
  inboundColumnsFromVoice,
  inboundVoiceAfterLegacyWrite,
  LEGACY_INBOUND_VOICE_FIELDS,
  LEGACY_OUTBOUND_VOICE_FIELDS,
  outboundColumnsFromVoice,
  outboundVoiceAfterLegacyWrite,
  planVoiceWrite,
  v1WriteOverStored,
  VOICE_V2_STORED_ERROR,
} from "@/lib/voice/store";
import { isStoredV2, readStoredVoice, storedVoiceRow, type StoredVoiceRow } from "@/lib/voice/read";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";
import { LEGACY_DEFAULT_OPENAI_MODEL } from "@/lib/openai-latest-model";
import { resolveVoiceChoice, voiceAfterEngineSwitch, voiceEngineOf } from "@/lib/voice/choice";
import type { Voice } from "@/lib/voice/contract";
import type { AgentPersonality } from "@/lib/voice-tuning";
import { outboundVoiceFromWire, slugForVoice, withWireVoiceId } from "@/lib/voice/voice-slugs";

/** The outbound save's refusal of a NEW voice it can't store (the screen shows outboundVoiceRefusedKey's line). */
export const OUTBOUND_VOICE_REFUSED = { error: "invalid_voice_config", fields: ["voice.voiceId: unknown voice"] };

export type RouteVoiceError = { status: 400 | 403 | 409; body: { error: string; fields?: string[] } };

/**
 * A voiceConfig write over a stored v2 voice: no change → nothing written
 * (the stored v2 voice kept); a change → 409 voice_v2_stored (a v1 write
 * would drop its v2 keys). null = a v1 / absent row: today's path.
 */
function overStoredV2(stored: unknown, where: string, next: Voice, row: StoredVoiceRow): { error: RouteVoiceError } | { updates: Record<string, unknown>; voice: Voice } | null {
  const over = v1WriteOverStored(stored, where, next, row);
  if (over === "keep") return { updates: {}, voice: next };
  if (over === "refuse") return { error: { status: 409, body: { error: VOICE_V2_STORED_ERROR } } };
  return null;
}

/**
 * Inbound: a `voiceConfig` patch → the legacy columns + voiceConfig to write.
 * `null` when the body has no voiceConfig (the route's legacy path runs).
 */
export function inboundVoiceConfigUpdates(
  rawBody: Record<string, unknown>,
  row: InboundVoiceColumns & { voiceConfig: unknown; model: string },
  isAdmin: boolean,
  allowedVoices: (model: string) => readonly string[],
): { error: RouteVoiceError } | { updates: Record<string, unknown>; voice: Voice } | null {
  // V8b: a voice CHOSEN by our catalogue id is resolved here, after the
  // admin gate saw the caller's own patch (lib/voice/choice.ts).
  if (!("voiceConfig" in rawBody)) return null;
  const conflict = conflictingFields(rawBody, LEGACY_INBOUND_VOICE_FIELDS);
  if (conflict.length) return { error: { status: 400, body: { error: "voice_config_conflict", fields: conflict } } };
  const current = currentInboundVoice(row.voiceConfig, row);
  // #666: the browser names the voice by its SLUG: from here on, what it sent
  // before (the stored voice itself when the slug names it, else our id). An
  // old tab's id / name is taken as is (one release); an unknown value stays
  // as sent and is refused below (400 invalid_voice_config), as before.
  const body = { ...rawBody, voiceConfig: withWireVoiceId(rawBody.voiceConfig, current.voiceId) };
  const plan = planVoiceWrite(current, body.voiceConfig, isAdmin);
  if (!plan.ok) return { error: { status: plan.status, body: { error: plan.error, fields: plan.fields } } };
  // V8e: an engine switch (admin-only, gated above) carries the voice to its
  // equivalent on the new engine; a voice chosen in the same save wins.
  const from = effectiveRealtimeProvider(row.realtimeProvider);
  const to = voiceEngineOf(plan.voice);
  // An override for the target engine written in this same save wins over
  // the switch: the planned voice is kept as the admin wrote it.
  const voice = resolveVoiceChoice(
    voiceAfterEngineSwitch(current, from, to),
    patchSetsOverride(body.voiceConfig, to) ? plan.voice : voiceAfterEngineSwitch(plan.voice, from, to),
    body.voiceConfig,
    to,
  );
  // An explicit `advanced.model: null` on OpenAI (the admin's "OpenAI default"
  // option, or "none" in the raw model select) un-pins: the column gets the
  // default marker, served as the latest offered model. Otherwise (no model in
  // the patch, or another engine picked) the stored column is kept, as before.
  const unpin = to === "openai" && patchClearsModel(body.voiceConfig);
  const built = inboundColumnsFromVoice(voice, unpin ? LEGACY_DEFAULT_OPENAI_MODEL : row.model);
  // #671: the voice layer reads a GPT-Live account as OpenAI, so its image
  // would write "openai" back. A save that does not pick an engine (every
  // tenant save; an admin's style / voice / model edit) keeps GPT-Live; an
  // admin who picks an engine in this save leaves it.
  const cols = isGptLiveStored(row.realtimeProvider) && !patchSetsEngine(body.voiceConfig) ? { ...built, realtimeProvider: GPT_LIVE } : built;
  if (!allowedVoices(cols.model).includes(cols.voice)) {
    return { error: { status: 400, body: { error: "invalid_voice_config", fields: ["voice.voiceId: not supported by this model"] } } };
  }
  const v2 = overStoredV2(row.voiceConfig, "inbound_write", voice, storedVoiceRow("agent_config", row));
  if (v2) return v2;
  return { updates: { ...cols, voiceConfig: voice }, voice };
}

/** Does a voiceConfig patch explicitly carry `engine` (an admin's engine pick)? */
function patchSetsEngine(patch: unknown): boolean {
  return !!patch && typeof patch === "object" && Object.prototype.hasOwnProperty.call(patch, "engine");
}

/** Does a voiceConfig patch explicitly carry `advanced.model: null` (OpenAI's default)? */
function patchClearsModel(patch: unknown): boolean {
  const advanced = (patch as { advanced?: unknown } | null)?.advanced;
  return !!advanced && typeof advanced === "object" && Object.prototype.hasOwnProperty.call(advanced, "model") && (advanced as { model?: unknown }).model === null;
}

/** Does a voiceConfig patch explicitly carry `advanced.voiceOverrides[engine]`? */
function patchSetsOverride(patch: unknown, engine: string): boolean {
  const advanced = (patch as { advanced?: unknown } | null)?.advanced;
  const overrides = advanced && typeof advanced === "object" ? (advanced as { voiceOverrides?: unknown }).voiceOverrides : undefined;
  return !!overrides && typeof overrides === "object" && Object.prototype.hasOwnProperty.call(overrides, engine);
}

/** Inbound legacy write: the voice to store next to the merged row. */
export function inboundVoiceConfigAfterLegacy(
  row: InboundVoiceColumns & { voiceConfig: unknown },
  updates: Partial<InboundVoiceColumns>,
): Voice {
  return inboundVoiceAfterLegacyWrite(row.voiceConfig, { ...row, ...updates });
}

/**
 * Inbound legacy write (admin `realtimeProvider` field): the updates to
 * store, with V8e applied — when the engine changes, the voice follows to its
 * equivalent (voice column / per-engine override). Otherwise exactly the
 * legacy behaviour (voiceConfig refreshed from the merged columns).
 */
export function inboundLegacyVoiceUpdates(
  row: InboundVoiceColumns & { voiceConfig: unknown; model: string },
  updates: Partial<InboundVoiceColumns>,
): Record<string, unknown> {
  const stored = inboundVoiceAfterLegacyWrite(row.voiceConfig, { ...row, ...updates });
  // A stored v2 voice is PRESERVED (never rewritten by this v1 refresh, which
  // would drop its v2 keys): voiceConfig is left out of the updates; the
  // columns follow exactly as today.
  const keepV2 = isStoredV2(readStoredVoice(row.voiceConfig, "inbound_legacy_write", storedVoiceRow("agent_config", row)));
  const from = effectiveRealtimeProvider(row.realtimeProvider);
  const to = effectiveRealtimeProvider("realtimeProvider" in updates ? updates.realtimeProvider : row.realtimeProvider);
  if (from === to) return keepV2 ? {} : { voiceConfig: stored };
  const voice = voiceAfterEngineSwitch(stored, from, to);
  const cols = inboundColumnsFromVoice(voice, (updates.model as string | undefined) ?? row.model);
  return keepV2 ? { voice: cols.voice, voiceProfile: cols.voiceProfile } : { voice: cols.voice, voiceProfile: cols.voiceProfile, voiceConfig: voice };
}

/** Outbound: a `voiceConfig` patch → legacy columns + voiceConfig; null if absent. */
export function outboundVoiceConfigUpdates(
  rawBody: Record<string, unknown>,
  row: OutboundVoiceColumns & { voiceConfig: unknown },
  isAdmin: boolean,
): { error: RouteVoiceError } | { updates: Record<string, unknown>; voice: Voice } | null {
  if (!("voiceConfig" in rawBody)) return null;
  const conflict = conflictingFields(rawBody, LEGACY_OUTBOUND_VOICE_FIELDS);
  if (conflict.length) return { error: { status: 400, body: { error: "voice_config_conflict", fields: conflict } } };
  // #666: the browser names the voice by its SLUG; the outbound columns store
  // the OpenAI voice name (as the list sent before). The stored name itself
  // (an old tab) is taken for one release. VP: only a NEW invalid voice is
  // refused (400 OUTBOUND_VOICE_REFUSED): the UNCHANGED stored value (sent as
  // stored, or as the slug the browser was served for it) always saves, even
  // one that would be refused today; it is written back as stored.
  const current = currentOutboundVoice(row.voiceConfig, row);
  let body = rawBody;
  const wire = (rawBody.voiceConfig as { voiceId?: unknown } | null)?.voiceId;
  if (typeof wire === "string") {
    const unchanged = wire === current.voiceId || wire === slugForVoice(current.voiceId);
    const stored = unchanged ? current.voiceId : outboundVoiceFromWire(wire);
    if (stored === null) return { error: { status: 400, body: OUTBOUND_VOICE_REFUSED } };
    body = { ...rawBody, voiceConfig: { ...(rawBody.voiceConfig as Record<string, unknown>), voiceId: stored } };
  }
  const plan = planVoiceWrite(current, body.voiceConfig, isAdmin);
  if (!plan.ok) return { error: { status: plan.status, body: { error: plan.error, fields: plan.fields } } };
  // The agent's speed (the 1–10 "vitesse" slider) is written ONLY by an
  // explicit `advanced.speed`. A pace write used to clear the speed, which
  // reset vitesse to step 6 — "Fast" could make an agent SLOWER. Outbound
  // calls don't use pace (no voice profile served), so it never clears it here.
  const patch = (body.voiceConfig ?? {}) as { advanced?: Record<string, unknown> };
  const speedWritten = !!patch.advanced && typeof patch.advanced === "object" && "speed" in patch.advanced;
  const personality = row.personality as AgentPersonality | null;
  const voice = speedWritten ? plan.voice : { ...plan.voice, advanced: { ...plan.voice.advanced, speed: current.advanced.speed } };
  const cols = outboundColumnsFromVoice(voice, personality);
  if (!speedWritten && personality?.vitesse !== undefined) cols.personality = { ...cols.personality, vitesse: personality.vitesse };
  const v2 = overStoredV2(row.voiceConfig, "outbound_write", voice, storedVoiceRow("outbound_agent", row));
  if (v2) return v2;
  return { updates: { ...cols, voiceConfig: voice }, voice };
}

/** Outbound legacy write: the voice to store next to the merged row (a v1 voice; see outboundLegacyVoiceFields). */
export function outboundVoiceConfigAfterLegacy(
  row: OutboundVoiceColumns & { voiceConfig: unknown },
  updates: Partial<OutboundVoiceColumns>,
): Voice {
  return outboundVoiceAfterLegacyWrite(row.voiceConfig, { ...row, ...updates });
}

/**
 * The voiceConfig update of an outbound legacy write. A stored v2 voice is
 * PRESERVED: no voiceConfig key (this v1 refresh would drop its v2 keys).
 */
export function outboundLegacyVoiceFields(
  row: OutboundVoiceColumns & { voiceConfig: unknown },
  updates: Partial<OutboundVoiceColumns>,
): { voiceConfig?: Voice } {
  if (isStoredV2(readStoredVoice(row.voiceConfig, "outbound_legacy_write", storedVoiceRow("outbound_agent", row)))) return {};
  return { voiceConfig: outboundVoiceConfigAfterLegacy(row, updates) };
}
