// The receptionist's voice panel writes the v2 voice profile. PURE: no DB,
// no env; the routes do the I/O (lib/voice/route-writes.ts).
//
// The panel stays v1 (style + pace + the v1 fields); the call is unchanged:
// it still reads the legacy columns, and those are written exactly as before.
//
//   - Stored v1 / NULL: today's v1 write, computed exactly as before (gate,
//     slug, engine switch, model un-pin, GPT-Live, allowed voices); the
//     columns are today's; the stored voice is that result read as v2
//     (voiceV1ToV2, lossless).
//   - Stored v2: the same gate on the stored voice's v1 view, then the v1
//     change is written onto the stored v2 voice with tamara-voice's ADMIN
//     merge (mergeVoiceV2): the receptionist's panel fields are v2 admin keys,
//     so never applyTenantVoiceEdit. warmth / emotion / language are never
//     named by the write. The columns are the merged voice's v1 view.
//     This replaces today's 409 voice_v2_stored.
//
// v1 style → sampleStyle; v1 pace → style.speed (PACE_TO_SPEED_STOP). A
// style or pace change is written with BOTH (one write: sampleStyle turns
// the preset rule off, and a non-warm sampleStyle clears the stops not
// resent), anchored first on the middle speed so the stop is always taken
// as an edit (a slider value equal to what it shows is no edit in v2).

import { mergeVoiceV2, PACE_TO_SPEED_STOP, toVoiceV1, voiceV1ToV2, type VoiceV2 } from "tamara-voice";

import { GPT_LIVE, isGptLiveStored } from "@/lib/gpt-live";
import { LEGACY_DEFAULT_OPENAI_MODEL } from "@/lib/openai-latest-model";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";
import { voicesFor } from "@/lib/realtime";
import { fromInboundColumns, type InboundVoiceColumns } from "@/lib/voice/adapters";
import { resolveVoiceChoice, voiceAfterEngineSwitch, voiceEngineOf } from "@/lib/voice/choice";
import { DEFAULT_VOICE_STYLE, type Voice } from "@/lib/voice/contract";
import { refusalFields } from "@/lib/api/refusal";
import { isStoredV2, readStoredVoice, storedVoiceRow } from "@/lib/voice/read";
import { inboundColumnsFromVoice, inboundVoiceAfterLegacyWrite, planVoiceWrite } from "@/lib/voice/store";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";

/** The receptionist's legacy voice columns (agent_configs), as read and as written. */
export type InboundColumns = InboundVoiceColumns;

export type ReceptionVoiceWriteInput = {
  /** agent_configs.voice_config as stored (v1, v2, null or garbage). */
  storedVoiceConfig: unknown;
  /** The legacy columns as stored today (the same shape inboundColumnsFromVoice returns / fromInboundColumns reads). */
  storedColumns: InboundColumns;
  /** The panel's v1 patch, exactly as the PUT routes receive it today. */
  v1Patch: unknown;
  /** Who saves: the existing gate's notion (tenant / admin). */
  actor: "tenant" | "admin";
};

export type ReceptionVoiceWriteResult =
  | { ok: true; voiceConfig: VoiceV2; columns: InboundColumns; unchanged: boolean }
  | { ok: false; status: number; body: unknown };

/** The style controls the reception panel shows: the pace (speed) only. */
const PANEL_CONTROLS = ["speed"] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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

const V1_PLAIN_KEYS = ["voiceId", "patience", "bargeIn", "keyTerms", "pronunciations", "noiseReduction", "languageLock", "engine"] as const;

/**
 * The v1 change from → to, as mergeVoiceV2 writes (admin). Returns the
 * patches to apply in order (one, or two when the style / pace changes: the
 * anchor on the middle speed, then the write). Never names warmth / emotion
 * (except to resend the stored stops a non-warm sampleStyle would clear),
 * language, pace, presetSpeed or presetTone.
 */
function v2PatchesForV1Change(from: Voice, to: Voice, stored: VoiceV2): Record<string, unknown>[] {
  const patch: Record<string, unknown> = {};
  for (const k of V1_PLAIN_KEYS) if (!same(from[k], to[k])) patch[k] = to[k];
  const advanced: Record<string, unknown> = {};
  const advKeys = new Set([...Object.keys(from.advanced), ...Object.keys(to.advanced)]) as Set<keyof Voice["advanced"]>;
  for (const k of advKeys) if (!same(from.advanced[k], to.advanced[k])) advanced[k] = to.advanced[k];
  if (from.style === to.style && from.pace === to.pace) {
    if (Object.keys(advanced).length) patch.advanced = advanced;
    return [patch];
  }
  // A speed write clears advanced.speed unless the same write sets one: resent.
  advanced.speed = to.advanced.speed;
  // The stops a non-warm sampleStyle would clear: warmth / emotion resent as stored.
  const kept: Record<string, unknown> = {};
  if (stored.style?.warmth !== undefined) kept.warmth = stored.style.warmth;
  if (stored.style?.emotion !== undefined) kept.emotion = stored.style.emotion;
  const anchor = { sampleStyle: DEFAULT_VOICE_STYLE, style: { speed: PACE_TO_SPEED_STOP.normal }, advanced: { speed: from.advanced.speed } };
  return [
    anchor,
    { ...patch, sampleStyle: to.style, style: { ...kept, speed: PACE_TO_SPEED_STOP[to.pace] }, advanced },
  ];
}

/** Applies the v1 change onto a stored v2 voice with the admin merge. */
function mergeV1ChangeIntoV2(stored: VoiceV2, from: Voice, to: Voice): { ok: true; value: VoiceV2 } | { ok: false; error: string } {
  let v = stored;
  for (const p of v2PatchesForV1Change(from, to, stored)) {
    const r = mergeVoiceV2(v, p, { visibleControls: PANEL_CONTROLS });
    if (!r.ok) return r;
    v = r.value;
  }
  return { ok: true, value: v };
}

/**
 * The receptionist panel's save. Refusals are today's (400 / 403), never a
 * 409 voice_v2_stored. See the top of this file.
 */
export function planReceptionVoiceV2Write(input: ReceptionVoiceWriteInput): ReceptionVoiceWriteResult {
  return planReceptionVoiceV2WriteWith(input, voicesFor);
}

/**
 * planReceptionVoiceV2Write with the voices allowed per model given (the
 * routes pass lib/realtime voicesFor, as before; some tests pass a list).
 */
export function planReceptionVoiceV2WriteWith(
  input: ReceptionVoiceWriteInput,
  allowedVoices: (model: string) => readonly string[],
): ReceptionVoiceWriteResult {
  const { storedVoiceConfig, storedColumns: row, actor } = input;
  const isAdmin = actor === "admin";
  const model = row.model ?? LEGACY_DEFAULT_OPENAI_MODEL;
  // The row's identity (id / userId) when the caller's object carries one: the fallback event's dedup key.
  const rowId = storedVoiceRow("agent_config", row);
  const read = readStoredVoice(storedVoiceConfig, "inbound_current", rowId);
  const current = read.v1 ?? fromInboundColumns(row);
  // #666: the browser names the voice by its SLUG (lib/voice/voice-slugs.ts).
  const v1Patch = withWireVoiceId(input.v1Patch, current.voiceId);
  // #671: a GPT-Live account (the column) re-saving its engine is not a new GPT-Live choice.
  const plan = planVoiceWrite(current, v1Patch, isAdmin, { storedEngine: row.realtimeProvider });
  if (!plan.ok) return { ok: false, status: plan.status, body: { error: plan.error, fields: plan.fields } };
  // V8e: an engine switch (admin-only, gated above) carries the voice to its
  // equivalent; an override for the target engine written in the same save wins.
  const from = effectiveRealtimeProvider(row.realtimeProvider);
  const to = voiceEngineOf(plan.voice);
  const planned = resolveVoiceChoice(
    voiceAfterEngineSwitch(current, from, to),
    patchSetsOverride(v1Patch, to) ? plan.voice : voiceAfterEngineSwitch(plan.voice, from, to),
    v1Patch,
    to,
  );

  let voiceConfig: VoiceV2;
  let voice: Voice;
  let unchanged = false;
  if (isStoredV2(read)) {
    const merged = mergeV1ChangeIntoV2(read.v2, read.v1, planned);
    if (!merged.ok) return { ok: false, status: 400, body: { error: "invalid_voice_config", fields: refusalFields([merged.error], isAdmin ? "admin" : "tenant") } };
    voiceConfig = merged.value;
    voice = toVoiceV1(merged.value);
    unchanged = same(merged.value, read.v2);
  } else {
    voice = planned;
    voiceConfig = voiceV1ToV2(planned);
  }

  // An explicit `advanced.model: null` on OpenAI un-pins: the column gets the
  // default marker. Otherwise the stored column is kept, as before.
  const unpin = to === "openai" && patchClearsModel(v1Patch);
  const built = inboundColumnsFromVoice(voice, unpin ? LEGACY_DEFAULT_OPENAI_MODEL : model);
  // #671: a save that does not pick an engine keeps GPT-Live.
  const columns = isGptLiveStored(row.realtimeProvider) && !patchSetsEngine(v1Patch) ? { ...built, realtimeProvider: GPT_LIVE } : built;
  if (!allowedVoices(columns.model).includes(columns.voice)) {
    return { ok: false, status: 400, body: { error: "invalid_voice_config", fields: refusalFields(["voice.voiceId: not supported by this model"], isAdmin ? "admin" : "tenant") } };
  }
  return { ok: true, voiceConfig, columns, unchanged };
}

/**
 * The legacy-only refresh (onboarding, internal-set-persona,
 * apply-default-prompt, an admin realtimeProvider change). A stored v2 voice
 * mirrors what the next columns hold (voiceId, engine, model, speed, pace,
 * the profile's v1 fields) with the admin merge; its sampleStyle, warmth,
 * emotion and language are kept. A v1 / absent / unreadable row: today's
 * refresh (a v1 voice derived from the columns, the stored style kept).
 */
export function refreshReceptionVoiceV2(input: { storedVoiceConfig: unknown; nextColumns: InboundColumns }): { voiceConfig: unknown } {
  const { storedVoiceConfig, nextColumns } = input;
  const read = readStoredVoice(storedVoiceConfig, "inbound_legacy_write", storedVoiceRow("agent_config", nextColumns));
  if (!isStoredV2(read)) return { voiceConfig: inboundVoiceAfterLegacyWrite(storedVoiceConfig, nextColumns) };
  const derived: Voice = { ...fromInboundColumns(nextColumns), style: read.v1.style };
  const merged = mergeV1ChangeIntoV2(read.v2, read.v1, derived);
  // A merge the contract refuses leaves the stored voice as it is.
  return { voiceConfig: merged.ok ? merged.value : storedVoiceConfig };
}

