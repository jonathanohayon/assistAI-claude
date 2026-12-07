// The « Voix et style » READ of one connector: what the screen shows and what
// a later GET / PATCH 200 serves. SERVER-ONLY, UNMOUNTED (no page or route
// uses it yet). Returns
//   { profile, engine, ifMatch, display: { controls, languages } }
// or null when `connectorId` is not a LIVE connector of `userId` (the
// caller answers 404).
//
//   - engine: the engine the connector's CALLS run on, through the ONE
//     resolution the picker and the call path share (a connector with its own
//     voice: lib/connectors/voice-choice.ts connectorServedVoice; without:
//     the account's, lib/voice/choice-load.ts receptionistServedChoice; both
//     run lib/voice/inbound-call-voice.ts). "auto" is never returned
//     (voiceEngineOf resolves it); no agent config or a resolution that
//     throws → null, and nothing to display.
//   - profile: the stored voice (the connector's own when the contract reads
//     it, else the account's: what its calls speak) as tamara-voice v2,
//     TENANT keys only (voiceId, style, language.preferred, engine, model).
//   - ifMatch: the first 16 hex of sha256(canonical JSON of the stored
//     connectors.voice_config); NULL → the hash of "null". Only the voice
//     column is hashed, so a name / number edit never changes it.
//   - display.controls: ui-core styleControls(engine, viewer, opened), each
//     with its own `inTest` flag and scaleState(stored, key).
//   - display.languages: ui-core callLanguages(engine, the voice the calls
//     speak there, catalogue, account language): the engine's catalogue
//     voices (tamara-voice) each speak every call language, so the engine /
//     model table decides; a voice outside that engine's list → none. Only
//     call-start languages (fr / he / en), never the account's
//     spoken-languages list.

import { createHash } from "node:crypto";

import { CALL_LANGUAGES, parseVoiceV2, VOICE_IDS, type CallLanguage, type VoiceStyleStops } from "tamara-voice";
import { GEMINI_VOICES, GROK_VOICES } from "tamara-voice/catalogue";
// OpenedStyles is exported by ui-core/voice-style only (0.4.1's "tamara-voice/ui-core" index exports the mic).
import { callLanguages, scaleState, styleControls, type OpenedStyles, type StyleKey, type StyleViewer, type VoiceLanguageCatalogue } from "tamara-voice/ui-core/voice-style";

import { accountConfig, connectorServedVoice, liveConnectorVoiceConfig } from "@/lib/connectors/voice-choice";
import { engineLanguagesFor, type EngineLanguages } from "@/lib/engine-languages";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "@/lib/realtime-provider";
import { effectiveEngineVoiceName, voiceEngineOf } from "@/lib/voice/choice";
import { choiceEngineDeps, receptionistServedChoice, type ChoiceAccountRow } from "@/lib/voice/choice-load";
import type { Voice } from "@/lib/voice/contract";
import { inboundOpenaiModel } from "@/lib/voice/inbound-call-voice";
import { currentInboundVoice } from "@/lib/voice/store";

/** The tenant keys of a stored voice (tamara-voice TENANT_VOICE_KEYS: voiceId, style, language, engine, model). */
export type TenantVoiceProfile = {
  voiceId: string;
  style?: VoiceStyleStops;
  language?: { preferred: CallLanguage };
  engine: string;
  model: string | null;
};

export type VoiceViewControl = {
  key: StyleKey;
  /** The control is shown to an admin only, « en test » (styleControls' own flag, unchanged). */
  inTest: boolean;
  stop: number;
  isDefault: boolean;
  fromPreset: boolean;
};

export type VoiceViewLanguage = { code: CallLanguage; isDefault: boolean };

export type ConnectorVoiceView = {
  profile: TenantVoiceProfile | null;
  engine: RealtimeProvider | null;
  ifMatch: string;
  display: { controls: VoiceViewControl[]; languages: VoiceViewLanguage[] };
};

export type ConnectorVoiceViewDeps = {
  account: (userId: string) => Promise<ChoiceAccountRow | null>;
  /** A LIVE connector of this account (its voice_config only); null = none. */
  connector: (userId: string, connectorId: string) => Promise<{ voiceConfig: unknown } | null>;
  /** The engine × language table the calls read. */
  engineLanguages: () => Promise<EngineLanguages>;
  /**
   * The style settings opened to tenants per engine (the rollout gate, a
   * SERVER switch). Default: nothing opened. The real reader is wired when
   * that switch lands.
   */
  opened: () => Promise<OpenedStyles> | OpenedStyles;
  /**
   * Which call languages each voice of `engine` speaks. No per-voice table
   * exists: every voice of the engine's catalogue list → every call
   * language (the engine / model table decides); a voice outside that list
   * → none (ui-core: no language row).
   */
  voiceLanguages: (engine: RealtimeProvider) => VoiceLanguageCatalogue["voices"];
};

/** Each engine's catalogue voice list (tamara-voice): the voice names a call on that engine can speak. */
export const ENGINE_CATALOGUE_VOICES: Readonly<Record<RealtimeProvider, readonly string[]>> = {
  openai: [...VOICE_IDS],
  gemini: [...GEMINI_VOICES],
  xai: [...GROK_VOICES],
};

export const connectorVoiceViewDeps: ConnectorVoiceViewDeps = {
  account: (userId) => accountConfig(userId),
  connector: (userId, connectorId) => liveConnectorVoiceConfig(userId, connectorId),
  engineLanguages: () => choiceEngineDeps.languages(),
  opened: () => ({}),
  voiceLanguages: (engine) => Object.fromEntries(ENGINE_CATALOGUE_VOICES[engine].map((id) => [id, [...CALL_LANGUAGES]])),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** JSON with every object's keys sorted, no whitespace. undefined members are dropped (as JSON.stringify does). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  const o = value as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/** The If-Match of a stored connectors.voice_config: sha256 of its canonical JSON, first 16 hex. */
export function voiceConfigIfMatch(voiceConfig: unknown): string {
  return createHash("sha256").update(canonicalJson(voiceConfig)).digest("hex").slice(0, 16);
}

/** The If-Match of a NULL voice_config (the hash of the literal string "null"). */
export const NULL_VOICE_CONFIG_IF_MATCH = createHash("sha256").update("null").digest("hex").slice(0, 16);

/** The stored voice's tenant keys, through the contract v2 reader; null = unreadable. */
export function tenantVoiceProfile(stored: unknown): TenantVoiceProfile | null {
  // TODO: swap parseVoiceV2 for readStoredVoice(raw, where) from lib/voice/read.ts once that reader is on main.
  const r = parseVoiceV2(stored);
  if (!r.ok) return null;
  const v = r.value;
  const profile: TenantVoiceProfile = { voiceId: v.voiceId, engine: v.engine, model: v.advanced.model ?? null };
  if (v.style && Object.keys(v.style).length > 0) profile.style = { ...v.style };
  if (v.language?.preferred) profile.language = { preferred: v.language.preferred };
  return profile;
}

/** The model the engine runs on (OpenAI: the account's model; Gemini / Grok: the worker's). */
function engineModel(engine: RealtimeProvider, cfg: ChoiceAccountRow): string {
  return engine === "openai" ? inboundOpenaiModel(cfg) : REALTIME_PROVIDER_MODEL[engine];
}

/**
 * The engine the connector's calls run on and the voice served there,
 * through the shared resolution. null = not resolvable.
 */
async function resolveEngine(cfg: ChoiceAccountRow | null, voiceConfig: unknown): Promise<{ engine: RealtimeProvider; voice: Voice } | null> {
  if (!cfg) return null;
  try {
    const served = await connectorServedVoice(cfg, voiceConfig);
    return served ? { engine: voiceEngineOf(served), voice: served } : await receptionistServedChoice(cfg);
  } catch (e) {
    console.warn(`[voice-view] engine resolution failed (${e instanceof Error ? e.constructor?.name || "Error" : typeof e})`);
    return null;
  }
}

export async function loadConnectorVoiceView(
  userId: string,
  connectorId: string,
  viewer: StyleViewer,
  deps: ConnectorVoiceViewDeps = connectorVoiceViewDeps,
): Promise<ConnectorVoiceView | null> {
  if (viewer !== "tenant" && viewer !== "admin") return null;
  if (!UUID.test(connectorId)) return null;
  const row = await deps.connector(userId, connectorId);
  if (!row) return null;
  const voiceConfig = row.voiceConfig ?? null;
  const ifMatch = voiceConfig === null ? NULL_VOICE_CONFIG_IF_MATCH : voiceConfigIfMatch(voiceConfig);

  const cfg = await deps.account(userId);
  // The stored voice the calls speak: the connector's own when the contract reads it, else the account's.
  const own = voiceConfig !== null && parseVoiceV2(voiceConfig).ok ? voiceConfig : null;
  const stored: unknown = own ?? (cfg ? currentInboundVoice(cfg.voiceConfig, cfg) : null);
  const profile = tenantVoiceProfile(stored);

  const resolved = await resolveEngine(cfg, voiceConfig);
  const engine = resolved?.engine ?? null;
  if (!resolved || !engine || !cfg || !profile) return { profile, engine, ifMatch, display: { controls: [], languages: [] } };

  const opened = await deps.opened();
  const controls: VoiceViewControl[] = [];
  for (const c of styleControls(engine, viewer, opened)) {
    const s = scaleState(stored, c.key);
    if (s) controls.push({ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset });
  }

  const table = await deps.engineLanguages();
  const catalogue: VoiceLanguageCatalogue = {
    engines: { [engine]: [...engineLanguagesFor(engine, engineModel(engine, cfg), table)] },
    voices: deps.voiceLanguages(engine),
  };
  // The voice the calls speak on that engine (the worker's name: an override,
  // the mapping or its gender default), never shown, only looked up.
  const spoken = effectiveEngineVoiceName(resolved.voice, engine);
  const choice = callLanguages(engine, spoken, catalogue, cfg.primaryLanguage);
  const languages = choice.offered.map((code) => ({ code, isDefault: code === choice.defaultLanguage }));

  return { profile, engine, ifMatch, display: { controls, languages } };
}
