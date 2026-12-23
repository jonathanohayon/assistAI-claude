// The microphone test's UNSAVED profile: a THIN adapter over the shared tenant
// voice edit (lib/voice/voice-edit.ts applyConnectorVoiceEdit), used by both
// sides of the web: the token route (lib/live-test/voice-test.ts, before
// signing) and the call config the worker reads for that session
// (lib/agent/session-config/inbound.ts, `voiceTest` param). SERVER-ONLY.
// Never writes anything.
//
// What you test is what you save: the SAME core as the vox save
// (lib/voice/connector-voice-save.ts), with the save's own inputs:
//   - the saved voice: the connector's own when the stored-voice reader reads
//     it (the save's rule), else the account's FOLLOWED (engine auto, model
//     null: followingAccount); an own voice the reader can't read → not testable;
//   - the engine the connector's calls run on (loadConnectorVoiceView's, the
//     one the save passes) and the opened styles (getStyleOpened);
//   - the viewer is always "tenant";
//   - the profile carries edited keys only, never engine / model (the save's
//     body rule): either → refused.
//   - M3 (VOX_ENGINE_CHOICE on only): the profile may carry the DRAFT engine
//     option as `engineOption` (an option key or "auto", the save's
//     `engineOption`), resolved by THE save's own function
//     (connector-voice-save.ts engineOptionEdit, then engineForEdit): the mic
//     runs on the engine the save would store. Switch off → that key is
//     refused like any unknown key (invalid_profile).
//   - VOX_VOICE_TONES open to the account: the profile may carry the draft `tone`,
//     by THE save's own functions (lib/voice/tones.ts takeTone, voice-edit.ts
//     applyTone); closed → refused like any unknown key.
// The core resolves a catalogue voice id exactly as the connector PATCH and
// validates the style controls shown on the resolved engine.

import type { OpenedStyles } from "tamara-voice/ui-core/voice-style";

import { RECEPTION_DRAFT_SCOPE } from "@/lib/live-test/policy";
import { engineOptionEdit, followingAccount } from "@/lib/voice/connector-voice-save";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";
import { isStoredV2, readStoredVoice, storedVersion, storedVoiceRow } from "@/lib/voice/read";
import type { ConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { takeTone, type VoiceTone } from "@/lib/voice/tones";
import { voxOpenedTones } from "@/lib/voice/tones-switch";
import { applyConnectorVoiceEdit, applyTone, engineForEdit, type ConnectorVoiceEdit } from "@/lib/voice/voice-edit";

/** The worker's query parameter: base64url(JSON.stringify({ connectorId?, profile, scope? })), at most 2 048 JSON bytes. */
export const VOICE_TEST_PARAM = "voiceTest";
export const VOICE_TEST_PARAM_MAX_JSON_BYTES = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VoiceTestMarker = {
  connectorId: string | null;
  profile: Record<string, unknown>;
  /**
   * "reception" = the receptionist's draft voice (lib/live-test/reception-draft.ts),
   * never with a connectorId. Absent on every other marker (today's shape exactly).
   */
  scope?: "reception";
};

/**
 * The `voiceTest` param → the marker, or null (absent, not base64url JSON,
 * too long, not { connectorId?: uuid, profile: plain object } exactly).
 * null = a plain web session: the caller serves today's config.
 */
export function parseVoiceTestParam(raw: string | null | undefined): VoiceTestMarker | null {
  if (!raw || raw.length > Math.ceil((VOICE_TEST_PARAM_MAX_JSON_BYTES * 4) / 3) + 4) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const text = Buffer.from(raw, "base64url").toString("utf8");
  if (Buffer.byteLength(text, "utf8") > VOICE_TEST_PARAM_MAX_JSON_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "connectorId" && k !== "profile" && k !== "scope")) return null;
  const p = o.profile;
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  if (o.connectorId !== undefined && (typeof o.connectorId !== "string" || !UUID.test(o.connectorId))) return null;
  // The scope is a CLOSED enum ("reception" only), and a reception draft never names a connector.
  if ("scope" in o && (o.scope !== RECEPTION_DRAFT_SCOPE || o.connectorId !== undefined)) return null;
  const marker: VoiceTestMarker = { connectorId: typeof o.connectorId === "string" ? o.connectorId.toLowerCase() : null, profile: p as Record<string, unknown> };
  return "scope" in o ? { ...marker, scope: RECEPTION_DRAFT_SCOPE } : marker;
}

/** The edit, plus the draft engine option (M3) and the draft tone it ran on (absent = none). */
export type AppliedTestProfile = ConnectorVoiceEdit & { engineOption?: string; tone?: VoiceTone };

/** The marker's profile for the mint: the tenant keys as sent (never engine / model) + the draft engine option. */
export function testMarkerProfile(applied: AppliedTestProfile): Record<string, unknown> {
  const { engine: _e, model: _m, ...keys } = applied.tenantKeys;
  void _e;
  void _m;
  const sent = applied.engineOption !== undefined ? { ...keys, engineOption: applied.engineOption } : applied.tenantKeys;
  return applied.tone !== undefined ? { ...sent, tone: applied.tone } : sent;
}

/** The inputs of a test edit, injected (production: lib/live-test/voice-test-edit-deps.ts). */
export interface TestEditDeps {
  /**
   * The connector's « Voix et style » view (loadConnectorVoiceView): the
   * engine its calls run on, the model, and the served engine per saved
   * language; null = not a live connector. The test's engine is picked from
   * it by THE save's function (voice-edit.ts engineForEdit).
   */
  view(
    userId: string,
    connectorId: string,
    opened: OpenedStyles,
  ): Promise<(Pick<ConnectorVoiceView, "engine" | "model" | "served"> & Partial<Pick<ConnectorVoiceView, "profile" | "engineChoice" | "servedByOption" | "optionPairs">>) | null>;
  /** The account's saved voice, as the save reads it; null without agent settings. */
  accountVoice(userId: string): Promise<unknown | null>;
  /** getStyleOpened (fail-closed, never throws). */
  opened(): Promise<OpenedStyles>;
  /** The tones opened to this account (default: voxOpenedTones, read at request time). */
  tones?: (userId: string) => Promise<readonly VoiceTone[]>;
  /** THE shared core (applyConnectorVoiceEdit); injectable only so a test can spy on it. */
  edit?: typeof applyConnectorVoiceEdit;
}

export type TestEditResult = { ok: true; value: AppliedTestProfile } | { ok: false; reason: "not_testable" | "invalid_profile" };

/**
 * The connector's saved voice + the tenant's unsaved profile → the voice the
 * test speaks, through the save's core. `storedVoiceConfig` = the connector's
 * stored voice_config (null = none of its own).
 */
export async function testVoiceEdit(
  userId: string,
  connectorId: string,
  storedVoiceConfig: unknown,
  profile: unknown,
  deps: TestEditDeps,
): Promise<TestEditResult> {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return { ok: false, reason: "invalid_profile" };
  // M3: the draft engine option (switch on only; off → the key is refused below by the shared edit).
  let engineOption: string | undefined;
  if ("engineOption" in profile && voxEngineChoiceEnabled()) {
    const { engineOption: o, ...rest } = profile as Record<string, unknown>;
    if (typeof o !== "string" || o.length < 1 || o.length > 64) return { ok: false, reason: "invalid_profile" };
    engineOption = o;
    profile = rest;
  }
  // The draft tone (the save's own rule).
  const toned = takeTone(profile as Record<string, unknown>, "tone" in (profile as object) ? await (deps.tones ?? voxOpenedTones)(userId) : []);
  if (!toned.ok) return { ok: false, reason: "invalid_profile" };
  profile = toned.profile;
  // The engine and the model never come from the browser (the save's body rule).
  if ("engine" in (profile as object) || "model" in (profile as object)) return { ok: false, reason: "invalid_profile" };
  const stored = storedVoiceConfig ?? null;
  const read = stored === null ? null : readStoredVoice(stored, "voice_test", storedVoiceRow("connector", null, { id: connectorId, userId }));
  // The save's rule: an own voice the reader can't read is never edited.
  if (read && !(isStoredV2(read) || (read.version === 1 && read.v1 !== null && storedVersion(stored) === 1))) return { ok: false, reason: "not_testable" };
  const saved = read ? stored : followingAccount(await deps.accountVoice(userId));
  if (saved == null) return { ok: false, reason: "not_testable" };
  const opened = await deps.opened();
  // The engine the NEXT call runs on once this draft is saved (the draft's
  // language's served engine, else today's): exactly the save's choice.
  const view = await deps.view(userId, connectorId, opened);
  if (!view) return { ok: false, reason: "not_testable" };
  // THE save's engine option rule (one resolution with the save), when the view carries the choice.
  const p = profile as Record<string, unknown>;
  const choice = engineOption !== undefined || view.engineChoice ? engineOptionEdit(view, { profile: p, engineTag: "", ifMatch: "", engineOption }) : null;
  if (choice && !choice.ok) return { ok: false, reason: choice.error === "engine_changed" ? "not_testable" : "invalid_profile" };
  const target = (choice?.ok ? choice.post : null) ?? engineForEdit(view, profile);
  if (!target) return { ok: false, reason: "not_testable" };
  const edited = choice?.ok ? { ...p, ...choice.keys } : profile;
  const edit = await (deps.edit ?? applyConnectorVoiceEdit)(saved, edited, target.engine, "tenant", opened);
  if (!edit.ok) return { ok: false, reason: "invalid_profile" };
  const spoken = toned.tone ? await applyTone(edit.value, toned.tone) : edit.value;
  if (!spoken) return { ok: false, reason: "invalid_profile" };
  return { ok: true, value: { ...spoken, ...(engineOption !== undefined ? { engineOption } : {}), ...(toned.tone ? { tone: toned.tone } : {}) } };
}
