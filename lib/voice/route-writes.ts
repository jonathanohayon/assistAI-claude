// Route-side glue for storing `voice` (V5). Pure: builds the column updates;
// the routes do the I/O. See lib/voice/store.ts for the rules.

import { refusalFields } from "@/lib/api/refusal";
import type { InboundVoiceColumns, OutboundVoiceColumns } from "@/lib/voice/adapters";
import {
  conflictingFields,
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
import { voiceAfterEngineSwitch } from "@/lib/voice/choice";
import { planReceptionVoiceV2WriteWith, refreshReceptionVoiceV2 } from "@/lib/voice/reception-v2-write";
import { toVoiceV1 } from "tamara-voice";
import type { Voice } from "@/lib/voice/contract";
import type { AgentPersonality } from "@/lib/voice-tuning";
import { outboundVoiceFromWire, slugForVoice } from "@/lib/voice/voice-slugs";

/** The outbound save's refusal of a NEW voice it can't store (the screen shows outboundVoiceRefusedKey's line). */
export const OUTBOUND_VOICE_REFUSED = { error: "invalid_voice_config", fields: ["voice.voiceId"] };

/** The legacy body fields a voiceConfig save conflicts with → the schema path they stand for (a tenant sees the neutral id of it). */
const LEGACY_TO_PATH: Record<string, string> = { voice: "voiceId", speed: "advanced.speed", model: "advanced.model", realtimeProvider: "engine", noiseReductionLevel: "noiseReduction" };
/** Admin: the legacy names as sent, as before. Tenant: neutral ids only (a legacy name like realtimeProvider names a supplier); unmapped names are dropped. */
function conflictFields(conflict: string[], isAdmin: boolean): string[] {
  return isAdmin ? conflict : refusalFields(conflict.map((f) => LEGACY_TO_PATH[f] ?? ""), "tenant");
}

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
 * Inbound (the receptionist panel): a `voiceConfig` patch → the legacy
 * columns + the v2 voiceConfig to write (lib/voice/reception-v2-write.ts:
 * the columns are today's; a stored v2 voice is merged, no 409).
 * `null` when the body has no voiceConfig (the route's legacy path runs).
 * `voice` = the written voice's v1 view.
 */
export function inboundVoiceConfigUpdates(
  rawBody: Record<string, unknown>,
  row: InboundVoiceColumns & { voiceConfig: unknown; model: string },
  isAdmin: boolean,
  allowedVoices: (model: string) => readonly string[],
): { error: RouteVoiceError } | { updates: Record<string, unknown>; voice: Voice } | null {
  if (!("voiceConfig" in rawBody)) return null;
  const conflict = conflictingFields(rawBody, LEGACY_INBOUND_VOICE_FIELDS);
  if (conflict.length) return { error: { status: 400, body: { error: "voice_config_conflict", fields: conflictFields(conflict, isAdmin) } } };
  const input = { storedVoiceConfig: row.voiceConfig, storedColumns: row, v1Patch: rawBody.voiceConfig, actor: isAdmin ? ("admin" as const) : ("tenant" as const) };
  const r = planReceptionVoiceV2WriteWith(input, allowedVoices);
  if (!r.ok) return { error: { status: r.status as RouteVoiceError["status"], body: r.body as RouteVoiceError["body"] } };
  const voice = toVoiceV1(r.voiceConfig);
  // A save that changes nothing on a stored v2 voice writes nothing (as before).
  if (r.unchanged) return { updates: {}, voice };
  return { updates: { ...r.columns, voiceConfig: r.voiceConfig }, voice };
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
  // A stored v2 voice is never rewritten by this v1 refresh (it would drop
  // its v2 keys): it MIRRORS the next columns with the admin v2 merge
  // (refreshReceptionVoiceV2), and is written only when that changes it.
  const isV2 = isStoredV2(readStoredVoice(row.voiceConfig, "inbound_legacy_write", storedVoiceRow("agent_config", row)));
  const from = effectiveRealtimeProvider(row.realtimeProvider);
  const to = effectiveRealtimeProvider("realtimeProvider" in updates ? updates.realtimeProvider : row.realtimeProvider);
  const v2Refresh = (cols: Partial<InboundVoiceColumns>): Record<string, unknown> => {
    const { voiceConfig } = refreshReceptionVoiceV2({ storedVoiceConfig: row.voiceConfig, nextColumns: { ...row, ...updates, ...cols } });
    return JSON.stringify(voiceConfig) === JSON.stringify(row.voiceConfig) ? {} : { voiceConfig };
  };
  if (from === to) return isV2 ? v2Refresh({}) : { voiceConfig: stored };
  const voice = voiceAfterEngineSwitch(stored, from, to);
  const cols = inboundColumnsFromVoice(voice, (updates.model as string | undefined) ?? row.model);
  const switched = { voice: cols.voice, voiceProfile: cols.voiceProfile };
  return isV2 ? { ...switched, ...v2Refresh(switched) } : { ...switched, voiceConfig: voice };
}

/** Outbound: a `voiceConfig` patch → legacy columns + voiceConfig; null if absent. */
export function outboundVoiceConfigUpdates(
  rawBody: Record<string, unknown>,
  row: OutboundVoiceColumns & { voiceConfig: unknown },
  isAdmin: boolean,
): { error: RouteVoiceError } | { updates: Record<string, unknown>; voice: Voice } | null {
  if (!("voiceConfig" in rawBody)) return null;
  const conflict = conflictingFields(rawBody, LEGACY_OUTBOUND_VOICE_FIELDS);
  if (conflict.length) return { error: { status: 400, body: { error: "voice_config_conflict", fields: conflictFields(conflict, isAdmin) } } };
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
