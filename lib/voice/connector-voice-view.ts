// The « Voix et style » READ of one connector: what the screen shows and what
// a later GET / PATCH 200 serves. SERVER-ONLY, UNMOUNTED (no page or route
// uses it yet). Returns
//   { profile, engine, model, ifMatch, display: { controls, languages } }
// and, for the browser, toBrowserView (no engine / model: an opaque engineTag).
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
//   - profile: the stored voice, read by lib/voice/read.ts readStoredVoice
//     (the connector's own when readable, else the account's: what its
//     calls speak) as tamara-voice v2,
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

import { applyTenantVoiceEdit, CALL_LANGUAGES, STYLE_STOPS, toVoiceV1, VOICE_IDS, type CallLanguage, type StyleStop, type VoiceStyleStops, type VoiceV2 } from "tamara-voice";
import { CALL_START_LANGUAGES, GEMINI_VOICES, GROK_VOICES, isCallStartLanguage } from "tamara-voice/catalogue";
// OpenedStyles is exported by ui-core/voice-style only (0.4.1's "tamara-voice/ui-core" index exports the mic).
import { callLanguages, scaleState, styleControls, type OpenedStyles, type StyleKey, type StyleViewer, type VoiceLanguageCatalogue } from "tamara-voice/ui-core/voice-style";

import { accountConfig, connectorCallVoice, connectorServedVoice, liveConnectorVoiceConfig } from "@/lib/connectors/voice-choice";
import { speaksOn } from "@/lib/engine-language-guard";
import { engineLanguagesFor, type EngineLanguages } from "@/lib/engine-languages";
import { effectiveRealtimeProvider, REALTIME_PROVIDER_MODEL, REALTIME_PROVIDERS, type RealtimeProvider } from "@/lib/realtime-provider";
import { catalogueIdFor, equivalentVoice } from "@/lib/voice/catalogue";
import { effectiveEngineVoiceName, tenantVoiceChoice, voiceEngineOf } from "@/lib/voice/choice";
import { adminEnginePairs, groupKeyFor, isOfferedPair, offeredEnginePairs, optionKeyFor, servedDisplay, type EnginePair, type ServedDisplay } from "@/lib/voice/engine-choice";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";
import { choiceEngineDeps, receptionistServedChoice, type ChoiceAccountRow } from "@/lib/voice/choice-load";
import { parseVoice, type Voice } from "@/lib/voice/contract";
import { effectiveCallLanguage, servedCallSpeedOpenai } from "@/lib/voice/engine";
import { LISTEN_STYLE } from "@/lib/voice/connector-voice-samples";
import { previewPlaybackRate } from "@/lib/voice/preview-rate";
import { SAMPLE_LANGUAGES, type SampleLanguage } from "@/lib/voice/samples";
import { sampleRendering } from "@/lib/voice/samples-store";
import { inboundTodayModel } from "@/lib/voice/inbound-call-voice";
import { servedModelOn } from "@/lib/openai-latest-model";
import { readStoredVoice, storedVoiceRow } from "@/lib/voice/read";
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

/** A voice the picker offers (VoxVoiceOption's shape without a sample: our catalogue id, never a supplier name). */
export type LanguageVoiceOption = { id: string; number: number; gender: "f" | "m"; recommended: boolean };

/**
 * What the screen shows for ONE call language, on the engine a call in that
 * language is SERVED on (the call's own resolution with that language: the
 * engine override and the ENGINE × LANGUAGE fallback included).
 */
export type VoiceLanguageEntry = {
  /** engineTagFor(that engine, its model): what a save of that language sends. */
  engineTag: string;
  /** The voices offered on that engine (tenantVoiceChoice's options: live voices only). */
  voices: LanguageVoiceOption[];
  /** scaleState of the STORED voice per control visible on that engine (display.controls' shape). */
  controls: VoiceViewControl[];
  /**
   * Every voice id of any language's `voices` (plus the stored voice's id) →
   * its catalogue equivalent on that engine (lib/voice/catalogue.ts
   * equivalentVoice, the call path's mapping); itself when offered there;
   * null = none, or not offered (not live) there.
   */
  equivalentOf: Record<string, string | null>;
  /**
   * M3 (VOX_ENGINE_CHOICE on, vox only): the public name of the model a call
   * in that language SENDS (the same resolution as engineTag). Only in
   * byOption's entries; the top-level byLanguage never carries it.
   */
  served?: ServedDisplay;
  /**
   * The « Écouter » playback rate (numbers only, computed here: the browser
   * never learns the engine): the warm sample played at the tempo a call in
   * that language speaks (connectorListenRate). `stored` = the voice as saved;
   * `speed[stop]` = once the speed scale is moved to `stop`. Absent = 1
   * (not OpenAI-served, or every rate is 1: the entry as before).
   */
  listenRate?: ConnectorListenRate;
};

export type ConnectorListenRate = { stored: number; speed: Partial<Record<StyleStop, number>> };

/** M3: one engine option the developer can pick (vox only; supplier / name / version / raw from the catalogue). */
export type EngineOptionView = { key: string; group: string } & ServedDisplay & {
  languages: CallLanguage[];
  /** Present (true) only on a pair a tenant is NOT offered: an admin pin, or listed to an admin viewer. */
  adminOnly?: true;
};

/** M3: the engine choice of an agent (vox only, switch on). */
export type EngineChoiceView = {
  /** The agent's option key, or "auto" (it follows the account). */
  current: string;
  /** The option "auto" currently means (the engine + model its calls run on with the saved language). */
  autoMeans: string;
  options: EngineOptionView[];
  /** An explicit engine whose stored language it can't speak: that language + what its calls run on (the fallback). */
  storedMismatch: null | { language: CallLanguage; served: ServedDisplay };
};

/** The (engine, model) a call is served on with a given saved language. SERVER-ONLY (never sent). */
export type ServedOnLanguage = { engine: RealtimeProvider; model: string };

export type ConnectorVoiceView = {
  profile: TenantVoiceProfile | null;
  engine: RealtimeProvider | null;
  /** The model the calls run on (server-side only: toBrowserView drops it); null with the engine. */
  model: string | null;
  ifMatch: string;
  display: { controls: VoiceViewControl[]; languages: VoiceViewLanguage[] };
  /** One entry per display.languages code. Absent = none (an unresolved view). */
  byLanguage?: Partial<Record<CallLanguage, VoiceLanguageEntry>>;
  /**
   * SERVER-ONLY (toBrowserView drops it): the (engine, model) per saved
   * language, for the save's tag check (lib/voice/voice-edit.ts
   * engineForEdit): the call-start languages + "auto" (no preferred
   * language: the account's) ONLY, filtered at the source; a profile naming
   * another language (es / ar / ru) is served as "auto" (effectiveCallLanguage),
   * which engineForEdit maps with isCallStartLanguage.
   */
  served?: Partial<Record<CallLanguage | "auto", ServedOnLanguage>>;
  /** M3 (switch on): the engine choice (toBrowserView: vox only). */
  engineChoice?: EngineChoiceView;
  /** M3 (switch on): per option key and "auto", the per-language entries (toBrowserView: vox only). */
  byOption?: Record<string, { byLanguage: Partial<Record<CallLanguage, VoiceLanguageEntry>> }>;
  /** M3, SERVER-ONLY: per option key and "auto", the served (engine, model) per saved language (the save's tag check). */
  servedByOption?: Record<string, Partial<Record<CallLanguage | "auto", ServedOnLanguage>>>;
  /** M3, SERVER-ONLY: option key → its (engine, model). */
  optionPairs?: Record<string, EnginePair>;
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
  /** M3's switch (default: voxEngineChoiceEnabled, read at request time). */
  engineChoiceOn?: () => boolean;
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

/** The reader label of this view (lib/voice/read.ts `where`). */
const WHERE = "connector_voice_view";

/** A v2 voice's tenant keys. */
function profileOf(v: VoiceV2): TenantVoiceProfile {
  const profile: TenantVoiceProfile = { voiceId: v.voiceId, engine: v.engine, model: v.advanced.model ?? null };
  if (v.style && Object.keys(v.style).length > 0) profile.style = { ...v.style };
  if (v.language?.preferred) profile.language = { preferred: v.language.preferred };
  return profile;
}

/** The stored voice's tenant keys, through the ONE stored-voice reader (v1 or v2); null = absent / unreadable. */
export function tenantVoiceProfile(stored: unknown): TenantVoiceProfile | null {
  const v2 = readStoredVoice(stored, WHERE).v2;
  return v2 ? profileOf(v2) : null;
}

/**
 * The model the call runs on: OpenAI = the model the call path serves (the
 * served voice's model, set by the same pipeline: the override's model, a
 * pinned one, else the account's, inboundOpenaiModel); Gemini / Grok = the
 * worker's model (REALTIME_PROVIDER_MODEL, as engineForCall's runningModel).
 */
function engineModel(engine: RealtimeProvider, cfg: ChoiceAccountRow, served: Voice): string {
  // On OpenAI the model the call SENDS: a default (null / the legacy id) is the latest offered.
  return engine === "openai" ? servedModelOn("openai", served.advanced.model || inboundTodayModel(cfg)) : REALTIME_PROVIDER_MODEL[engine];
}

/**
 * The engine the connector's calls run on and the voice served there,
 * through the shared resolution. null = not resolvable.
 */
async function resolveEngine(cfg: ChoiceAccountRow | null, connectorId: string, voiceConfig: unknown): Promise<{ engine: RealtimeProvider; voice: Voice } | null> {
  if (!cfg) return null;
  try {
    const served = await connectorServedVoice(cfg, connectorId, voiceConfig);
    return served ? { engine: voiceEngineOf(served), voice: served } : await receptionistServedChoice(cfg);
  } catch (e) {
    console.warn(`[voice-view] engine resolution failed (${e instanceof Error ? e.constructor?.name || "Error" : typeof e})`);
    return null;
  }
}

/**
 * The account's voice as the base of an agent's FIRST own voice: engine
 * "auto" and model null, so the agent keeps FOLLOWING the account's engine
 * and model (as an agent created with a voice does). The account's voice
 * names the account's engine and model (built from its columns), which
 * would otherwise PIN the agent to them. Everything else as stored.
 */
export function followingAccount(accountVoice: unknown): unknown {
  if (!accountVoice || typeof accountVoice !== "object" || Array.isArray(accountVoice)) return accountVoice ?? null;
  const v = accountVoice as Record<string, unknown>;
  const advanced = v.advanced && typeof v.advanced === "object" && !Array.isArray(v.advanced) ? { ...(v.advanced as Record<string, unknown>), model: null } : v.advanced;
  return { ...v, engine: "auto", advanced };
}

/** `base` (a stored v2 voice) with an explicit engine + model (an engine option), everything else as stored. */
export function withEngine(base: unknown, engine: RealtimeProvider, model: string): unknown {
  if (!base || typeof base !== "object" || Array.isArray(base)) return base;
  const v = base as Record<string, unknown>;
  const advanced = v.advanced && typeof v.advanced === "object" && !Array.isArray(v.advanced) ? { ...(v.advanced as Record<string, unknown>), model } : { model };
  return { ...v, engine, advanced };
}

/** `base` following the account again (engine "auto", model null): followingAccount's form. */
export function asAuto(base: unknown): unknown {
  return followingAccount(base);
}

/** The `served` key of a saved language: a call-start language as is, any other (or none) → "auto". */
export function servedKey(language: unknown): CallLanguage | "auto" {
  return isCallStartLanguage(language) ? (language as CallLanguage) : "auto";
}

/**
 * The voice a call is served when the agent's saved voice is `base` with its
 * preferred language set to `language` ("auto" = none): the call's own
 * pipeline (lib/connectors/voice-choice.ts connectorCallVoice, as the
 * connector PATCH's check), never a second resolution. null = `base` can't
 * take that language.
 */
async function servedOnLanguage(cfg: ChoiceAccountRow, base: unknown, language: CallLanguage | "auto"): Promise<{ engine: RealtimeProvider; model: string; voice: Voice; stored: VoiceV2 } | null> {
  const cand = applyTenantVoiceEdit(base, { language: { preferred: language } });
  if (!cand.ok) return null;
  const v1 = parseVoice(toVoiceV1(cand.value));
  if (!v1.ok) return null;
  const voice = await connectorCallVoice(cfg, v1.value, cand.value, effectiveRealtimeProvider(cfg.realtimeProvider));
  const engine = voiceEngineOf(voice);
  return { engine, model: engineModel(engine, cfg, voice), voice, stored: cand.value };
}

/** The speed the warm sample « Écouter » plays was RENDERED at (the render's own options; absent = 1). */
function listenSampleSpeed(language: CallLanguage, voiceName: string): number {
  const lang = (SAMPLE_LANGUAGES as readonly string[]).includes(language) ? (language as SampleLanguage) : "fr";
  return sampleRendering({ voiceId: voiceName, style: LISTEN_STYLE, language: lang }).speed ?? 1;
}

/**
 * The vox « Écouter » rate for ONE call language (the same rule as the
 * receptionist's, lib/voice/choice-load.ts receptionistListenRate):
 * previewPlaybackRate(the call's OpenAI speed ÷ the warm sample's rendered
 * speed; 1 on any other served engine).
 *   - the call's speed: servedCallSpeedOpenai (lib/voice/engine.ts) on the
 *     voice the call is SERVED (servedOnLanguage: the call's own pipeline)
 *     with the stored v2 voice the inbound route passes
 *     (lib/agent/session-config/inbound.ts toEngineSettings `stored`: only a
 *     connector WITH its own voice; `ownSaved` false = none, the v1 speed);
 *   - `speed[stop]`: the voice as a save with the speed scale on `stop` would
 *     store it (applyTenantVoiceEdit over the visible controls, the save's
 *     own edit), through the same pipeline. Only when the speed scale shows.
 * null = not OpenAI-served (the helper gives 1 everywhere: no extra
 * resolution), or every rate is 1 (the entry as before).
 */
async function connectorListenRate(
  cfg: ChoiceAccountRow,
  base: unknown,
  language: CallLanguage,
  served: { engine: RealtimeProvider; voice: Voice; stored: VoiceV2 },
  visibleControls: readonly StyleKey[],
  ownSaved: boolean,
): Promise<ConnectorListenRate | null> {
  if (served.engine !== "openai") return null;
  const rateOf = (engine: RealtimeProvider, voice: Voice, stored: VoiceV2 | null) =>
    previewPlaybackRate({ engine, callSpeed: servedCallSpeedOpenai(voice, stored), sampleSpeed: listenSampleSpeed(language, voice.voiceId) });
  const out: ConnectorListenRate = { stored: rateOf(served.engine, served.voice, ownSaved ? served.stored : null), speed: {} };
  if (visibleControls.includes("speed")) {
    const atStops = await Promise.all(
      STYLE_STOPS.map(async (stop) => {
        const edited = applyTenantVoiceEdit(base, { style: { speed: stop } }, { visibleControls: [...visibleControls] });
        const r = edited.ok ? await servedOnLanguage(cfg, edited.value, language) : null;
        return [stop, r ? rateOf(r.engine, r.voice, r.stored) : null] as const;
      }),
    );
    for (const [stop, rate] of atStops) if (rate !== null) out.speed[stop] = rate;
  }
  return out.stored === 1 && Object.values(out.speed).every((r) => r === 1) ? null : out;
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
  // The stored voice the calls speak, as v2 (lib/voice/read.ts): the
  // connector's own when readable, else the account's (its stored voice, else
  // the one derived from its legacy columns).
  const own = readStoredVoice(voiceConfig, WHERE, storedVoiceRow("connector", null, { id: connectorId, userId })).v2;
  const stored: VoiceV2 | null =
    own ??
    (cfg
      ? (readStoredVoice(cfg.voiceConfig, WHERE, storedVoiceRow("agent_config", cfg)).v2 ?? readStoredVoice(currentInboundVoice(cfg.voiceConfig, cfg), WHERE).v2)
      : null);
  const profile = stored ? profileOf(stored) : null;

  const resolved = await resolveEngine(cfg, connectorId, voiceConfig);
  const engine = resolved?.engine ?? null;
  const model = resolved && cfg ? engineModel(resolved.engine, cfg, resolved.voice) : null;
  if (!resolved || !engine || !model || !cfg || !stored || !profile) return { profile, engine, model, ifMatch, display: { controls: [], languages: [] } };

  const opened = await deps.opened();
  const controlsOn = (e: RealtimeProvider): VoiceViewControl[] => {
    const out: VoiceViewControl[] = [];
    for (const c of styleControls(e, viewer, opened)) {
      const s = scaleState(stored, c.key);
      if (s) out.push({ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset });
    }
    return out;
  };
  const controls = controlsOn(engine);

  const table = await deps.engineLanguages();
  /** The call languages `voice` speaks on `e` (ui-core callLanguages over our engine × language table). */
  const languagesOn = (e: RealtimeProvider, m: string, voice: Voice) => {
    const catalogue: VoiceLanguageCatalogue = { engines: { [e]: [...engineLanguagesFor(e, m, table)] }, voices: deps.voiceLanguages(e) };
    // The voice the calls speak on that engine (the worker's name: an override,
    // the mapping or its gender default), never shown, only looked up.
    return callLanguages(e, effectiveEngineVoiceName(voice, e), catalogue, cfg.primaryLanguage).offered;
  };
  const spoken = effectiveEngineVoiceName(resolved.voice, engine);
  const storedId = catalogueIdFor(engine, spoken);
  const choiceOn = (deps.engineChoiceOn ?? voxEngineChoiceEnabled)();

  type Served = { engine: RealtimeProvider; model: string; voice: Voice; stored: VoiceV2 };
  /**
   * The per-language part of the view over one saved base: the served
   * (engine, model, voice) per call-start language + "auto", the languages
   * offered and their byLanguage entries. `only` = an EXPLICIT engine option:
   * no language fallback in the view (only the languages that engine / model
   * speaks itself); absent = today's fallback-widened list. `withServed` adds
   * each entry's `served` display (M3, switch on). `ownSaved` = the calls
   * read `b` as the connector's OWN stored voice (the inbound route passes a
   * stored v2 then): false only for today's base of an agent without its own
   * voice; an engine option is saved as the agent's own voice.
   */
  const buildLanguages = async (b: unknown, only: ((l: CallLanguage) => boolean) | null, withServed: boolean, ownSaved = true) => {
    const served: Partial<Record<CallLanguage | "auto", Served>> = {};
    for (const key of [...CALL_START_LANGUAGES, "auto"] as const) {
      try {
        const r = await servedOnLanguage(cfg, b, key);
        if (r) served[key] = r;
      } catch (e) {
        console.warn(`[voice-view] language resolution failed (${e instanceof Error ? e.constructor?.name || "Error" : typeof e})`);
      }
    }
    // The languages offered: every call-start language a call can be SERVED in
    // (its served engine speaks it, and offers it for the voice), the union over
    // the engines the fallback routes to; plus the agent's saved language when
    // it no longer is (what its calls still start in). An explicit option: only
    // the languages its engine speaks itself.
    const offered = CALL_LANGUAGES.filter((l) => {
      if (!isCallStartLanguage(l)) return false;
      if (only && !only(l as CallLanguage)) return false;
      const s = served[l as CallLanguage];
      if (s && speaksOn(s.engine, s.model, l, table) && languagesOn(s.engine, s.model, s.voice).includes(l)) return true;
      return !only && l === saved && !!s;
    }) as CallLanguage[];
    const byLanguage: Partial<Record<CallLanguage, VoiceLanguageEntry>> = {};
    const lists = new Map<CallLanguage, { s: Served; voices: LanguageVoiceOption[] }>();
    for (const l of offered) {
      const s = served[l]!;
      const voices = tenantVoiceChoice(s.voice, s.engine).options.map((o) => ({ id: o.id, number: o.number, gender: o.gender, recommended: o.recommended }));
      lists.set(l, { s, voices });
    }
    const keys = [...new Set([...[...lists.values()].flatMap((x) => x.voices.map((v) => v.id)), ...(storedId ? [storedId] : [])])];
    for (const [l, { s, voices }] of lists) {
      const live = new Set(voices.map((v) => v.id));
      const equivalentOf: Record<string, string | null> = {};
      for (const k of keys) {
        const eq = equivalentVoice(k, s.engine);
        equivalentOf[k] = eq && live.has(eq.id) ? eq.id : null;
      }
      const entry: VoiceLanguageEntry = { engineTag: engineTagFor(s.engine, s.model), voices, controls: controlsOn(s.engine), equivalentOf };
      if (withServed) entry.served = servedDisplay(s.model);
      // « Écouter » at the call's tempo (OpenAI-served only). Fail-soft: a throw → no rate (1, the entry as before).
      try {
        const rate = await connectorListenRate(cfg, b, l, s, entry.controls.map((c) => c.key), ownSaved);
        if (rate) entry.listenRate = rate;
      } catch (e) {
        console.warn(`[voice-view] listen rate failed (${e instanceof Error ? e.constructor?.name || "Error" : typeof e})`);
      }
      byLanguage[l] = entry;
    }
    return { served, offered, byLanguage };
  };

  // Per saved language: the engine a call in that language is SERVED on (the
  // call's own resolution with that language, the fallback included), over the
  // base the save edits (the agent's own voice, else the account's, following it).
  const base = own ?? followingAccount(stored);
  const saved = own?.language?.preferred;
  // The top-level byLanguage stays today's, byte for byte, switch on or off (no `served`):
  // the served names live under byOption only (the bundle allow-list's fields).
  const today = await buildLanguages(base, null, false, !!own);
  const { served, offered, byLanguage } = today;
  const defaultLanguage = offered.find((l) => l === cfg.primaryLanguage) ?? offered[0] ?? null;
  const languages = offered.map((code) => ({ code, isDefault: code === defaultLanguage }));
  const servedOut = (m: Partial<Record<CallLanguage | "auto", Served>>) => {
    const out: Partial<Record<CallLanguage | "auto", ServedOnLanguage>> = {};
    for (const [k, v] of Object.entries(m)) out[k as CallLanguage | "auto"] = { engine: v!.engine, model: v!.model };
    return out;
  };

  const view: ConnectorVoiceView = { profile, engine, model, ifMatch, display: { controls, languages }, byLanguage, served: servedOut(served) };
  if (!choiceOn) return view;

  // ── M3 (switch on): the engine choice ────────────────────────────────
  const ownEngine = own && (REALTIME_PROVIDERS as readonly string[]).includes(own.engine) ? (own.engine as RealtimeProvider) : null;
  // The pair an explicit agent runs on: its engine, and OpenAI's stored model (else the account's); Gemini / Grok = the worker's.
  const currentPair: EnginePair | null = ownEngine
    ? { engine: ownEngine, model: ownEngine === "openai" ? servedModelOn("openai", own!.advanced.model || inboundTodayModel(cfg)) : REALTIME_PROVIDER_MODEL[ownEngine] }
    : null;
  // What a call without a preferred language starts in (effectiveCallLanguage: the account's, else fr).
  const accountLanguage = effectiveCallLanguage(null, cfg.primaryLanguage).language;
  const pairs = offeredEnginePairs();
  const listed = (q: EnginePair) => pairs.some((p) => p.engine === q.engine && p.model === q.model);
  // An admin (the admin twin route) may pin the admin picker's pairs too (M3 (iii)).
  if (viewer === "admin") for (const p of adminEnginePairs()) if (!listed(p)) pairs.push(p);
  // An explicit pair that is not offered (an admin pin): listed, so the screen can show what the agent runs on.
  if (currentPair && !listed(currentPair)) pairs.push(currentPair);

  const byOption: Record<string, { byLanguage: Partial<Record<CallLanguage, VoiceLanguageEntry>> }> = {};
  const servedByOption: Record<string, Partial<Record<CallLanguage | "auto", ServedOnLanguage>>> = {};
  const optionPairs: Record<string, EnginePair> = {};
  // "auto" first: what the agent gets when it follows the account (today's list, the fallback included).
  // For an "auto" agent it IS today's list (the same entries + `served`); an explicit agent's is rebuilt as "auto".
  const autoBuild = currentPair
    ? await buildLanguages(asAuto(base), null, true)
    : { served, byLanguage: Object.fromEntries(Object.entries(byLanguage).map(([l, e]) => [l, { ...e!, served: servedDisplay(served[l as CallLanguage]!.model) }])) as Partial<Record<CallLanguage, VoiceLanguageEntry>> };
  byOption.auto = { byLanguage: autoBuild.byLanguage };
  servedByOption.auto = servedOut(autoBuild.served);
  const options: EngineOptionView[] = [];
  for (const p of pairs) {
    const speaks = (l: string) => speaksOn(p.engine, p.model, l, table);
    const b = await buildLanguages(withEngine(base, p.engine, p.model), speaks, true);
    const key = optionKeyFor(p.engine, p.model);
    options.push({ key, group: groupKeyFor(p.engine), ...servedDisplay(p.model), languages: b.offered, ...(isOfferedPair(p) ? {} : { adminOnly: true as const }) });
    byOption[key] = { byLanguage: b.byLanguage };
    // Server-side: the served pair per saved language the option speaks ("auto" = the account's language).
    const sv: Partial<Record<CallLanguage | "auto", Served>> = {};
    for (const l of b.offered) if (b.served[l]) sv[l] = b.served[l];
    if (b.served.auto && speaks(accountLanguage)) sv.auto = b.served.auto;
    servedByOption[key] = servedOut(sv);
    optionPairs[key] = p;
  }
  const autoNow = servedByOption.auto[servedKey(saved)] ?? servedByOption.auto.auto;
  // The legacy case: an explicit engine whose stored language (else the account's) it can't speak.
  // Its calls run on the fallback (the top-level served); nothing is rewritten.
  let storedMismatch: EngineChoiceView["storedMismatch"] = null;
  if (currentPair) {
    // The call's own rule (effectiveCallLanguage): the agent's preferred start language, else the account's.
    const language = (effectiveCallLanguage(own, cfg.primaryLanguage).language as CallLanguage) ?? null;
    const actual = served[servedKey(saved)];
    if (isCallStartLanguage(language) && actual && !speaksOn(currentPair.engine, currentPair.model, language, table)) storedMismatch = { language, served: servedDisplay(actual.model) };
  }
  const engineChoice: EngineChoiceView = {
    current: currentPair ? optionKeyFor(currentPair.engine, currentPair.model) : "auto",
    autoMeans: autoNow ? optionKeyFor(autoNow.engine, autoNow.model) : optionKeyFor(engine, model),
    options,
    storedMismatch,
  };
  return { ...view, engineChoice, byOption, servedByOption, optionPairs };
}

// ── What the BROWSER may see ───────────────────────────────────────────────

/**
 * An opaque tag of the (engine, model) the calls run on, for the browser (it
 * never names either): the first 12 hex of sha256("engine:" + engine +
 * "|model:" + model). An admin engine or model change changes it.
 */
export function engineTagFor(engine: RealtimeProvider, model: string): string {
  return createHash("sha256").update(`engine:${engine}|model:${model}`).digest("hex").slice(0, 12);
}

/** The browser's profile: the tenant keys minus the engine and the model. */
export type BrowserVoiceProfile = Omit<TenantVoiceProfile, "engine" | "model">;

/** The view a browser may receive: no engine, no model; the pair as an opaque tag (null = unresolved). */
export type BrowserVoiceView = {
  profile: BrowserVoiceProfile | null;
  engineTag: string | null;
  ifMatch: string;
  display: ConnectorVoiceView["display"];
  /** Per display.languages code: what the screen shows for that language (catalogue ids and opaque tags only). */
  byLanguage: Partial<Record<CallLanguage, VoiceLanguageEntry>>;
  /** M3, vox only (switch on): the engine choice; absent on reception / leads and when off. */
  engineChoice?: EngineChoiceView;
  /** M3, vox only (switch on): per option key and "auto", the per-language entries. */
  byOption?: Record<string, { byLanguage: Partial<Record<CallLanguage, VoiceLanguageEntry>> }>;
};

/**
 * A byLanguage map without the vox-only fields (the M3 `served` display and
 * the vox « Écouter » `listenRate`): the same objects when none carries one.
 */
function withoutServed(m: Partial<Record<CallLanguage, VoiceLanguageEntry>>): Partial<Record<CallLanguage, VoiceLanguageEntry>> {
  if (!Object.values(m).some((e) => e && ("served" in e || "listenRate" in e))) return m;
  const out: Partial<Record<CallLanguage, VoiceLanguageEntry>> = {};
  for (const [l, e] of Object.entries(m)) {
    const { served: _served, listenRate: _listenRate, ...rest } = e!;
    void _served;
    void _listenRate;
    out[l as CallLanguage] = rest;
  }
  return out;
}

/**
 * The browser's view. `site` = the site of the ACCOUNT the view is for: the
 * M3 fields (engineChoice, byOption, each entry's `served`: supplier and model
 * names) reach a browser on "vox" ONLY; reception / leads (or unknown) never
 * get them. With the switch off the view has none: the output is today's.
 */
export function toBrowserView(view: ConnectorVoiceView, site?: string | null): BrowserVoiceView {
  let profile: BrowserVoiceProfile | null = null;
  if (view.profile) {
    const { engine: _engine, model: _model, ...rest } = view.profile;
    void _engine;
    void _model;
    profile = rest;
  }
  const engineTag = view.engine && view.model ? engineTagFor(view.engine, view.model) : null;
  const vox = site === "vox";
  const byLanguage = vox ? (view.byLanguage ?? {}) : withoutServed(view.byLanguage ?? {});
  const out: BrowserVoiceView = { profile, engineTag, ifMatch: view.ifMatch, display: view.display, byLanguage };
  if (vox && view.engineChoice && view.byOption) {
    out.engineChoice = view.engineChoice;
    out.byOption = view.byOption;
  }
  return out;
}
