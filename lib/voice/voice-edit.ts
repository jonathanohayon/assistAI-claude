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
//     the edit's RESOLVED engine: ui-core styleControls(engine, viewer,
//     opened), passed as visibleControls. "auto" (the stored or edited
//     engine) is the engine the calls run on (`resolvedEngine`, resolved by
//     the caller with the call path's own resolution). A hidden control is
//     refused; a hidden stored stop is kept byte-for-byte.
//   - the result must read back as a v1-compatible voice (the call path's
//     contract), else refused.
//
// tamara-voice is loaded with a dynamic import on purpose (as the microphone
// test's): a caller on the CALL path must lose only the edit, never the call,
// if the module fails to load.

import type { VoiceV2 } from "tamara-voice";
import type { OpenedStyles, StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { RealtimeProvider } from "@/lib/realtime-provider";
import { parseVoice, type Voice } from "@/lib/voice/contract";

const voiceModule = () => import("tamara-voice");
const uiCoreModule = () => import("tamara-voice/ui-core/voice-style");

export type ConnectorVoiceEdit = {
  /** The voice to store (v2), what the module accepted. */
  v2: VoiceV2;
  /** Its v1-compatible reading, through the web's own contract (what today's call path serves). */
  v1: Voice;
  /** The accepted tenant keys only (a JSON copy of the profile's). */
  tenantKeys: Record<string, unknown>;
};

export type ConnectorVoiceEditResult = { ok: true; value: ConnectorVoiceEdit } | { ok: false };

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
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return { ok: false };
  if (viewer !== "tenant" && viewer !== "admin") return { ok: false };
  try {
    const { applyTenantVoiceEdit, toVoiceV1, TENANT_VOICE_KEYS } = await voiceModule();
    const { styleControls } = await uiCoreModule();
    // The edit's engine: the one the result names, "auto" = the calls' engine.
    const draft = applyTenantVoiceEdit(saved, profile);
    if (!draft.ok) return { ok: false };
    const engine: RealtimeProvider = draft.value.engine === "auto" ? resolvedEngine : draft.value.engine;
    const visibleControls = styleControls(engine, viewer, opened).map((c) => c.key);
    const r = applyTenantVoiceEdit(saved, profile, { visibleControls });
    if (!r.ok) return { ok: false };
    const v1 = parseVoice(toVoiceV1(r.value));
    if (!v1.ok) return { ok: false };
    const tenantKeys: Record<string, unknown> = {};
    const p = profile as Record<string, unknown>;
    for (const k of TENANT_VOICE_KEYS) {
      if (k in p && p[k] !== undefined) tenantKeys[k] = JSON.parse(JSON.stringify(p[k]));
    }
    return { ok: true, value: { v2: r.value, v1: v1.value, tenantKeys } };
  } catch {
    return { ok: false };
  }
}
