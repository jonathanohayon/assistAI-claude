// THE tenant voice edit, in ONE place: a profile (the « Voix et style »
// screen's tenant keys) applied over a SAVED voice. SERVER-ONLY, never writes.
// Shared by the vox save (PATCH /api/vox/connectors/[id]/voice,
// lib/voice/connector-voice-save.ts) and, once it lands, the microphone test
// (lib/live-test/voice-test-profile.ts applyTestProfile has the same rules):
// what you test is what you save.
//
// The rules (tamara-voice 0.4.1 contract v2):
//   - only the tenant keys (TENANT_VOICE_KEYS: voiceId, style,
//     language.preferred, engine, model) are accepted; any other key, free
//     text, a value outside its list, a wrong type → refused as a whole;
//   - applyTenantVoiceEdit over the SAVED voice: every admin key comes from
//     it, and a style control that was not edited stays as stored (absent
//     stays absent: THE rule of v2);
//   - the style controls the editor may change are those its screen SHOWS on
//     the engine the call is SERVED on: ui-core styleControls(engine, viewer,
//     opened), passed as visibleControls. That engine is `resolvedEngine`
//     (resolved by the caller with the call path's own resolution: an admin
//     pin, the engine override and the ENGINE × LANGUAGE fallback included;
//     the save passes the POST-edit one, the edited language's), unless the
//     edit itself changes the engine (editServedEngine). A hidden control is
//     refused; a hidden stored stop is kept byte-for-byte.
//   - the result must read back as a v1-compatible voice (the call path's
//     contract), else refused.
//   - FIRST, a chosen voice is RESOLVED exactly as the connector PATCH does
//     (lib/connectors/write.ts voiceToStore: planVoiceWrite → resolveVoiceChoice
//     → pinEngineVoice, on the edit's engine): the screen sends OUR catalogue
//     id (e.g. "voice-302"); the voice id becomes its OpenAI equivalent and
//     advanced.voiceOverrides[engine] the engine's own voice (Gemini / Grok).
//     The overrides are written onto the SAVED voice (server-side, never from
//     the body), then the tenant edit runs with the resolved voice id. Only a
//     voice the screen OFFERS is accepted: lib/voice/catalogue.ts
//     voiceSpeakableLive (one of our ids, of the engine the call is SERVED
//     on, speakable on a live call: the picker's own filter and the connector
//     PATCH's check); anything else is refused. The resolution itself stays on
//     the edit's engine (an admin pin kept), as the connector PATCH stores it.
//
// tamara-voice is loaded with a dynamic import on purpose (as the microphone
// test's): a caller on the CALL path must lose only the edit, never the call,
// if the module fails to load.

import type { VoiceV2 } from "tamara-voice";
import { isCallStartLanguage } from "tamara-voice/catalogue";
import type { OpenedStyles, StyleViewer } from "tamara-voice/ui-core/voice-style";

import { connectorEngine, pinEngineVoice } from "@/lib/connectors/voice-engine";
import { REALTIME_PROVIDERS, type RealtimeProvider, GPT_LIVE_STORED } from "@/lib/realtime-provider";
import { voiceSpeakableLive } from "@/lib/voice/catalogue";
import { editModels } from "@/lib/voice/engine-choice";
import { resolveVoiceChoice } from "@/lib/voice/choice";
import { parseVoice, type Voice } from "@/lib/voice/contract";
import type { ConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { refusalPaths } from "@/lib/voice/refusal-fields";
import { planVoiceWrite } from "@/lib/voice/store";
import type { OwnerVoicePatch } from "@/lib/voice/owner-voice-edit";
import { type VoiceTone, withTone } from "@/lib/voice/tones";

const voiceModule = () => import("tamara-voice");
const uiCoreModule = () => import("tamara-voice/ui-core/voice-style");

/**
 * The engine an edit's call is SERVED on: the engine the screen was built
 * for and the call runs on (`resolvedEngine`, the view's: lib/connectors/voice-choice.ts
 * connectorServedVoice, the resolution of connectorCallEngine, which the
 * connector PATCH checks against: an admin pin AND the ENGINE × LANGUAGE
 * fallback included), unless the edit itself changes the engine (never from
 * the routes: engine / model are refused in their bodies) → the edited one
 * ("auto" = `resolvedEngine`). A stored admin pin the language moves to a
 * fallback engine is NOT the engine checked: the call speaks the fallback's
 * voices, the ones the screen offers.
 */
export function editServedEngine(storedEngine: string, editedEngine: string, resolvedEngine: RealtimeProvider): RealtimeProvider {
  if (editedEngine === storedEngine || editedEngine === "auto") return resolvedEngine;
  return editedEngine as RealtimeProvider;
}

/**
 * THE engine an edit is checked and applied on: the (engine, model) the NEXT
 * call runs on once `profile` is saved. A profile that edits the language
 * (`language.preferred`) → that language's served engine (view.served: the
 * call's own resolution with it, the ENGINE × LANGUAGE fallback included):
 * a call-start language → its entry; any other value → "auto"'s (the call
 * serves a non-start language as the account's); no language edit, or a view
 * without `served` → the view's own. The
 * save (lib/voice/connector-voice-save.ts) and the microphone test call this
 * one function. null = the view's engine is unresolved.
 */
export function engineForEdit(
  view: Pick<ConnectorVoiceView, "engine" | "model" | "served">,
  profile: unknown,
): { engine: RealtimeProvider; model: string } | null {
  if (!view.engine || !view.model) return null;
  const today = { engine: view.engine, model: view.model };
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return today;
  const language = (profile as Record<string, unknown>).language;
  if (!language || typeof language !== "object" || Array.isArray(language)) return today;
  const preferred = (language as Record<string, unknown>).preferred;
  if (typeof preferred !== "string") return today;
  // The call's own rule (effectiveCallLanguage): a language that is not a
  // call-start one (es / ar / ru, "auto") → the account's, served as "auto".
  return (isCallStartLanguage(preferred) ? view.served?.[preferred] : view.served?.auto) ?? today;
}

export type ConnectorVoiceEdit = {
  /** The voice to store (v2), what the module accepted. */
  v2: VoiceV2;
  /** Its v1-compatible reading, through the web's own contract (what today's call path serves). */
  v1: Voice;
  /** The accepted tenant keys only (a JSON copy of the profile's). */
  tenantKeys: Record<string, unknown>;
};

/**
 * The voice-choice resolution of the connector PATCH, applied to a tenant
 * profile: `{ saved, profile }` with the engine's override written onto the
 * saved voice and the profile's voiceId resolved; unchanged without a
 * voiceId; null = refused (unreadable saved voice, invalid choice).
 */
export async function resolveProfileVoice(
  saved: unknown,
  profile: Record<string, unknown>,
  resolvedEngine: RealtimeProvider,
  viewer: StyleViewer,
): Promise<{ saved: unknown; profile: Record<string, unknown> } | null> {
  if (typeof profile.voiceId !== "string") return { saved, profile };
  const { parseVoiceV2, toVoiceV1 } = await voiceModule();
  const stored = parseVoiceV2(saved);
  if (!stored.ok) return null;
  const base = parseVoice(toVoiceV1(stored.value));
  if (!base.ok) return null;
  // The edit's engine: the profile's, else the saved one's; "auto" = the calls' engine.
  const asNamed = typeof profile.engine === "string" ? profile.engine : stored.value.engine;
  // GPT-Live (« openai_live », an M3 option only while GPT_LIVE_SERVED is on) speaks OpenAI's voices: the voice
  // layer resolves it as « openai »; the profile keeps « openai_live » for the stored engine.
  const named = asNamed === GPT_LIVE_STORED ? "openai" : asNamed;
  if (named !== "auto" && !(REALTIME_PROVIDERS as readonly string[]).includes(named)) return null;
  const patch = { voiceId: profile.voiceId };
  const plan = planVoiceWrite(base.value, patch, viewer === "admin");
  if (!plan.ok) return null;
  const engine = connectorEngine({ ...plan.voice, engine: named as Voice["engine"] }, resolvedEngine);
  // Only a voice the screen offers: one the call can speak live on the engine
  // the call is SERVED on (the language fallback included), as the connector PATCH.
  if (!voiceSpeakableLive(profile.voiceId, editServedEngine(stored.value.engine, named, resolvedEngine))) return null;
  const next = pinEngineVoice(resolveVoiceChoice(base.value, plan.voice, patch, engine), engine);
  const overrides = next.advanced.voiceOverrides;
  const same = JSON.stringify(overrides) === JSON.stringify(stored.value.advanced.voiceOverrides);
  return {
    saved: same ? saved : { ...stored.value, advanced: { ...stored.value.advanced, voiceOverrides: overrides } },
    profile: { ...profile, voiceId: next.voiceId },
  };
}

export type ConnectorVoiceEditResult = { ok: true; value: ConnectorVoiceEdit } | { ok: false; fields: string[] };

/**
 * `profile` over `saved` → the voice to store, or a refusal. `resolvedEngine`
 * = the engine the calls run on ("auto" resolved by the caller); `viewer` and
 * `opened` decide which style controls the screen shows (an admin sees
 * warmth / emotion « en test » on every engine; a tenant only where opened).
 * Never throws (a module failure = a refusal).
 */
export async function applyConnectorVoiceEdit(
  saved: unknown,
  profile: unknown,
  resolvedEngine: RealtimeProvider,
  viewer: StyleViewer,
  opened: OpenedStyles,
): Promise<ConnectorVoiceEditResult> {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return { ok: false, fields: [] };
  if (viewer !== "tenant" && viewer !== "admin") return { ok: false, fields: [] };
  try {
    const { applyTenantVoiceEdit, parseVoiceV2, toVoiceV1, TENANT_VOICE_KEYS } = await voiceModule();
    const { styleControls } = await uiCoreModule();
    const original = profile as Record<string, unknown>;
    const resolved = await resolveProfileVoice(saved, original, resolvedEngine, viewer);
    // resolveProfileVoice refuses only a voice choice (or an unreadable saved voice).
    if (!resolved) return { ok: false, fields: typeof original.voiceId === "string" ? ["voice.voiceId"] : [] };
    saved = resolved.saved;
    profile = resolved.profile;
    // The controls the screen shows: those of the engine the call is SERVED on
    // (editServedEngine: the view's, the voice check's, the microphone's).
    // models: the offered models per engine (M3: an engine option stores its model; the
    // routes' bodies never carry one otherwise, so this changes nothing without M3).
    // An admin may also pin the admin picker's models (M3 (iii), the admin twin route).
    const models = editModels(viewer);
    const draft = applyTenantVoiceEdit(saved, profile, { models });
    if (!draft.ok) return { ok: false, fields: refusalPaths(draft.error) };
    const before = parseVoiceV2(saved);
    if (!before.ok) return { ok: false, fields: [] };
    const engine = editServedEngine(before.value.engine, draft.value.engine, resolvedEngine);
    const visibleControls = styleControls(engine, viewer, opened).map((c) => c.key);
    const r = applyTenantVoiceEdit(saved, profile, { visibleControls, models });
    if (!r.ok) return { ok: false, fields: refusalPaths(r.error) };
    const v1 = parseVoice(toVoiceV1(r.value));
    if (!v1.ok) return { ok: false, fields: [] };
    const tenantKeys: Record<string, unknown> = {};
    // The tenant keys AS SENT (our catalogue id, not the resolved name).
    const p = original;
    for (const k of TENANT_VOICE_KEYS) {
      if (k in p && p[k] !== undefined) tenantKeys[k] = JSON.parse(JSON.stringify(p[k]));
    }
    return { ok: true, value: { v2: r.value, v1: v1.value, tenantKeys } };
  } catch {
    return { ok: false, fields: [] };
  }
}

/** The edited voice with a tone (lib/voice/tones.ts takeTone); null = refused. The save and the microphone test share it. */
export async function applyTone(edit: ConnectorVoiceEdit, tone: VoiceTone): Promise<ConnectorVoiceEdit | null> {
  try {
    const v2 = withTone(edit.v2, tone);
    if (!v2) return null;
    const v1 = parseVoice((await voiceModule()).toVoiceV1(v2));
    return v1.ok ? { ...edit, v2, v1: v1.value } : null;
  } catch {
    return null;
  }
}

/**
 * The OWNER keys (lib/voice/owner-voice-edit.ts splitOwnerKeys, validated)
 * over the voice the shared edit produced: tamara-voice mergeVoiceV2, so only
 * the named keys change (`advanced` key by key) and every other key is kept.
 * null = refused (the result does not read back as a v1-compatible voice:
 * the call path's contract).
 */
export async function applyOwnerVoiceKeys(v2: VoiceV2, owner: OwnerVoicePatch): Promise<VoiceV2 | null> {
  try {
    const { mergeVoiceV2, toVoiceV1 } = await voiceModule();
    const r = mergeVoiceV2(v2, owner);
    if (!r.ok) return null;
    return parseVoice(toVoiceV1(r.value)).ok ? r.value : null;
  } catch {
    return null;
  }
}
