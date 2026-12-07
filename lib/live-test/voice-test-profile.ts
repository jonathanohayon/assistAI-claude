// The microphone test's UNSAVED profile, in ONE place for both sides of the
// web: the token route (lib/live-test/voice-test.ts, before signing) and the
// call config the worker reads for that session (lib/agent/session-config/
// inbound.ts, `voiceTest` param). SERVER-ONLY. Never writes anything.
//
// The profile is applied by tamara-voice's applyTenantVoiceEdit over the
// SAVED voice: the connector's own when the contract reads it, else the
// account's. Any failure = the saved voice (the caller decides what "saved"
// serves); nothing else from the profile can reach the session: only the
// tenant keys (voiceId, style, language, engine, model) are accepted.
//
// The style controls a tenant may edit are the ones their screen SHOWS on the
// edit's RESOLVED engine (tamara-voice 0.4.1: ui-core styleControls(engine,
// "tenant"), passed as applyTenantVoiceEdit's visibleControls). "auto" is
// resolved to the account's engine first; a hidden control is refused.
//
// tamara-voice is loaded with a dynamic import on purpose: this module sits on
// the CALL path (the call config), where a module that fails to load must
// cost only the test voice (fail-safe: the saved voice), never the call.

import type { VoiceV2 } from "tamara-voice";

import type { RealtimeProvider } from "@/lib/realtime-provider";
import { parseVoice, type Voice } from "@/lib/voice/contract";

const voiceModule = () => import("tamara-voice");
const uiCoreModule = () => import("tamara-voice/ui-core/voice-style");

/** The worker's query parameter: base64url(JSON.stringify({ connectorId?, profile })), at most 2 048 JSON bytes. */
export const VOICE_TEST_PARAM = "voiceTest";
export const VOICE_TEST_PARAM_MAX_JSON_BYTES = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type VoiceTestMarker = { connectorId: string | null; profile: Record<string, unknown> };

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
  if (Object.keys(o).some((k) => k !== "connectorId" && k !== "profile")) return null;
  const p = o.profile;
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  if (o.connectorId !== undefined && (typeof o.connectorId !== "string" || !UUID.test(o.connectorId))) return null;
  return { connectorId: typeof o.connectorId === "string" ? o.connectorId.toLowerCase() : null, profile: p as Record<string, unknown> };
}

/** True when the contract reads `stored` as a saved voice (v1 or v2) a profile can be applied over. */
export async function voiceAppliable(stored: unknown): Promise<boolean> {
  if (stored == null) return false;
  const { applyTenantVoiceEdit } = await voiceModule();
  return applyTenantVoiceEdit(stored, {}).ok;
}

/** The saved voice a test profile is applied over: the connector's own when readable, else the account's. */
export async function testProfileBase(connectorVoice: unknown, accountVoice: () => Promise<unknown> | unknown): Promise<unknown | null> {
  if (await voiceAppliable(connectorVoice)) return connectorVoice;
  const account = await accountVoice();
  return (await voiceAppliable(account)) ? account : null;
}

export type AppliedTestProfile = {
  /** The effective voice (v2), what the module accepted. */
  v2: VoiceV2;
  /** Its v1-compatible reading, through the web's own contract (what today's call path serves). */
  v1: Voice;
  /** The accepted tenant keys only (a JSON copy): what the token's metadata carries. */
  tenantKeys: Record<string, unknown>;
};

/**
 * `profile` over `saved`, or null when refused (unknown / admin key, free
 * text, wrong type, a style control the tenant's screen hides on the edit's
 * engine, unreadable saved voice). `accountEngine` resolves "auto".
 */
export async function applyTestProfile(saved: unknown, profile: unknown, accountEngine: RealtimeProvider): Promise<AppliedTestProfile | null> {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  const { applyTenantVoiceEdit, toVoiceV1, TENANT_VOICE_KEYS } = await voiceModule();
  const { styleControls } = await uiCoreModule();
  // The edit's engine: the one the result names, "auto" = the account's.
  const draft = applyTenantVoiceEdit(saved, profile);
  if (!draft.ok) return null;
  const engine: RealtimeProvider = draft.value.engine === "auto" ? accountEngine : draft.value.engine;
  const visibleControls = styleControls(engine, "tenant").map((c) => c.key);
  const r = applyTenantVoiceEdit(saved, profile, { visibleControls });
  if (!r.ok) return null;
  const v1 = parseVoice(toVoiceV1(r.value));
  if (!v1.ok) return null;
  const tenantKeys: Record<string, unknown> = {};
  const p = profile as Record<string, unknown>;
  for (const k of TENANT_VOICE_KEYS) {
    if (k in p && p[k] !== undefined) tenantKeys[k] = JSON.parse(JSON.stringify(p[k]));
  }
  return { v2: r.value, v1: v1.value, tenantKeys };
}
