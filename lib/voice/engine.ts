// `voice` → the engine settings the worker consumes today. Pure.
//
// These are exactly the fields the worker reads to build the voice engine
// (config-fetcher → agent.ts): realtimeProvider, model, voice, speed (the
// BASE speed: the legacy custom speed, else 1), noiseReductionLevel and the
// full voiceProfile. Voice v2: the web serves the pace STOP (5 values,
// voiceProfile.pace) and the worker maps it per engine (tamara-voice
// speedFor): a native speed where the engine has one, a pacing sentence
// where it does not. The web no longer folds the two end paces.

import { VOICE_STYLE_PRESETS, type Voice } from "@/lib/voice/contract";
import { SPEED_STOP_TO_PACE, STYLE_PRESET_STOPS } from "tamara-voice";
import { isCallStartLanguage } from "tamara-voice/catalogue";
import { ADMIN_STYLE_MAX, mapOpenAI, resolveVoiceProfile } from "tamara-voice/engine";

import { reportVoiceContractFallback, voiceModule, type StoredVoiceRow, type VoiceV2 } from "@/lib/voice/read";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import type { VoicePace } from "@/lib/voice/public";
import { DEFAULT_VOICE_PROFILE, type VoiceProfile } from "@/lib/voice-profile";

export interface EngineSettings {
  realtimeProvider: RealtimeProvider;
  model: string;
  voice: string;
  speed: number;
  noiseReductionLevel: number;
  voiceProfile: VoiceProfile;
}

export interface EngineContext {
  /** Model used when the voice doesn't name one (inbound column default / outbound env). */
  defaultModel: string;
  /**
   * false = the voice's own values, without the style preset. Used to write
   * the legacy columns (which hold base values): applying the style there
   * would apply it twice once it is served. Default true.
   */
  applyStyle?: boolean;
  /**
   * The STORED voice read as v2 (lib/voice/read.ts readStoredVoice) when the
   * served `v` comes from one; null / absent = today's computation exactly.
   * Only its style and language are applied here (VP decision (a): the web
   * applies v2, the worker applies nothing of it).
   */
  stored?: VoiceV2 | null;
  /** The row `stored` was read from (the fallback event's once-a-day identity). */
  storedRow?: StoredVoiceRow;
  /**
   * The call's language rules already in the prompt: the effective
   * primaryLanguage and the persona's spoken languages. The v2 language
   * sentence is emitted only when it can't contradict them
   * (languageSentenceForCall). Absent = no language sentence.
   */
  callLanguage?: { primary: string; spoken: readonly string[] };
}

/**
 * The served speaking-style line: the style text, then the language
 * sentence, then the ADMIN's own speakingStyle free text (VP: in that order,
 * inside speakingStyle). The admin's text is cut at tamara-voice's ADMIN_STYLE_MAX
 * characters; the module's sentences are NEVER cut. No style and no language
 * text → the admin's text verbatim (byte-identical to today). The ONE place
 * the placement lives.
 */
export function servedStyleLine(styleText: string, languageSentence: string, adminSpeakingStyle: string): string {
  const ours = [styleText, languageSentence].filter(Boolean);
  return ours.length
    ? [...ours, adminSpeakingStyle.trim().slice(0, ADMIN_STYLE_MAX).trim()].filter(Boolean).join(" ")
    : adminSpeakingStyle;
}

/**
 * The ONE language of an inbound call (VP's "(A) the language source"):
 * the connector agent's stored `language.preferred` when it is a language a
 * call can start in (tamara-voice CALL_START_LANGUAGES), else the account's
 * primaryLanguage, else "fr". `fromAgent` = the agent's language won; the
 * caller then serves `language` as the call's primaryLanguage everywhere (the
 * prompt's language directive, the worker's primaryLanguage, the sentence).
 * The receptionist (no stored agent voice), an agent without a preferred
 * language, or one outside the start set (es / ar / ru) → fromAgent false and
 * `language` = today's `primaryLanguage ?? "fr"` (the payload unchanged).
 */
export function effectiveCallLanguage(
  agentVoice: VoiceV2 | null | undefined,
  accountPrimary: string | null | undefined,
): { language: string; fromAgent: boolean } {
  const preferred = agentVoice?.language?.preferred;
  if (isCallStartLanguage(preferred)) return { language: preferred, fromAgent: true };
  return { language: accountPrimary ?? "fr", fromAgent: false };
}

/**
 * A connector call speaking its agent's language: the admin's languageHint
 * would name another language (the worker's transcription language, Gemini's
 * language and the lock line all read `languageHint`, else primaryLanguage),
 * so a hint that is neither "auto" nor the call's language is served "auto":
 * the served primaryLanguage (= the call's) then decides everywhere. The
 * agent's language not winning (the receptionist, no preferred) → `e` as is.
 */
export function withCallLanguageHint(e: EngineSettings, call: { language: string; fromAgent: boolean }): EngineSettings {
  const hint = e.voiceProfile.languageHint;
  if (!call.fromAgent || hint === "auto" || hint === call.language) return e;
  return { ...e, voiceProfile: { ...e.voiceProfile, languageHint: "auto" } };
}

/**
 * The v2 language sentence (voice v2 / tamara-voice 0.6.0: always "", the
 * module's languageInstructions returns "" — the ONE language rule lives in
 * the prompt's language block, lib/persona/languages.ts). Kept for its tests
 * and a mixed-version window. Before: only when it said what the prompt said.
 * ONE source: the stored preferred language must BE the call's effective
 * primaryLanguage (effectiveCallLanguage: on a connector call whose agent
 * names a start language, that language IS the call's primary; elsewhere the
 * account's, which a different preferred never overrides). A preferred
 * outside CALL_START_LANGUAGES is never emitted. Never with a spoken-languages
 * list (that block says "otherwise answer in <primary>", the sentence says
 * "switch to the caller's language"), never under the admin's languageLock
 * (tamara-voice: "" — the lock line is the only rule). No call language
 * known → "".
 */
export function languageSentenceForCall(stored: VoiceV2, call: EngineContext["callLanguage"]): string {
  if (!call) return "";
  const preferred = stored.language?.preferred;
  if (!isCallStartLanguage(preferred) || preferred !== call.primary) return "";
  if (call.spoken.some((l) => l !== call.primary)) return "";
  return voiceModule.languageInstructions(stored);
}

/** Thrown when the stored voice is not the one being served (a caller bug): today's computation then. */
class StoredMismatch extends Error {}

function v2EngineSettings(v: Voice, stored: VoiceV2, ctx: EngineContext): EngineSettings {
  const a = v.advanced;
  const provider: RealtimeProvider = v.engine === "auto" ? "openai" : v.engine;
  // The served voice must be the stored one's v1 view on everything the style reads.
  const view = voiceModule.toVoiceV1(stored);
  if (
    view.style !== v.style ||
    view.pace !== v.pace ||
    view.languageLock !== v.languageLock ||
    view.advanced.speakingStyle !== a.speakingStyle ||
    view.advanced.speed !== a.speed
  ) {
    throw new StoredMismatch();
  }
  // ONE speed form (tamara-voice callStyle): the pace STOP is served as is
  // (5 values, no end-pace fold: the slider stop, a kept v1 pace, a kept
  // preset speed or the preset's own stop); the speed is the base speed only
  // (today's v1EngineSettings), never a style factor.
  const cs = voiceModule.callStyle(stored, provider);
  if (cs.version === 0) throw new StoredMismatch();
  const speakingStyle = servedStyleLine(cs.instruction, languageSentenceForCall(stored, ctx.callLanguage), a.speakingStyle);
  const today = v1EngineSettings(v, { ...ctx, stored: null });
  return { ...today, voiceProfile: { ...today.voiceProfile, pace: cs.pace, speakingStyle } };
}

/**
 * `voice` → the engine settings. With a stored v2 voice (ctx.stored) and the
 * style applied, the style and language come from tamara-voice; FAIL SOFT:
 * any throw → today's computation + one voice_contract_fallback event.
 */
export function toEngineSettings(v: Voice, ctx: EngineContext): EngineSettings {
  if (ctx.applyStyle === false || !ctx.stored) return v1EngineSettings(v, ctx);
  try {
    return v2EngineSettings(v, ctx.stored, ctx);
  } catch (e) {
    reportVoiceContractFallback({
      reason: e instanceof StoredMismatch ? "stored_mismatch" : "module_threw",
      version: typeof ctx.stored.version === "number" ? ctx.stored.version : null,
      where: "engine_settings",
      ...(ctx.storedRow ? { row: ctx.storedRow } : {}),
    });
    return v1EngineSettings(v, ctx);
  }
}

/**
 * The served speed of a v1 voice: the BASE speed only, i.e. the legacy custom
 * speed, else 1 (voice v2: the pace travels as the stop, voiceProfile.pace,
 * and the worker maps it per engine; no style factor, no end-pace fold). It
 * is NOT the speed an OpenAI call speaks: the worker still applies the stop
 * and clamps it (servedCallSpeedOpenai below). The same on every engine.
 */
export function servedV1Speed(v: Voice): number {
  return v.advanced.speed ?? 1;
}

/**
 * The served pace stop of a v1 voice. The voice's own pace when it is not
 * "normal"; at "normal", an old style preset that carries a speed (dynamic /
 * calm) serves its stop (tamara-voice STYLE_PRESET_STOPS: dynamic = fast,
 * calm = slow), on top of a kept custom speed as the preset's factor was
 * before; the same rule as tamara-voice callStyle for a stored voice.
 * `applyStyle` false = the legacy column write: the voice's own pace, no preset.
 */
export function servedV1Pace(v: Voice, applyStyle = true): VoicePace {
  if (!applyStyle || v.pace !== "normal") return v.pace;
  return SPEED_STOP_TO_PACE[STYLE_PRESET_STOPS[v.style].speed];
}

/**
 * The speed an OpenAI call served `v` really speaks: the payload this file
 * builds for it (v1EngineSettings: the base `speed` and the voiceProfile.pace
 * stop), read by tamara-voice's OWN mapOpenAI, the function the worker runs
 * (v0.6.0: base x the stop's OpenAI factor, clamped to the OpenAI band
 * 0.90-1.10, Q8). Never a second copy of the formula, so it cannot drift from
 * the call. Read by the pre-rendered opener (lib/voice/reception-stored-voice.ts).
 */
export function servedCallSpeedOpenai(v: Voice): number {
  const e = v1EngineSettings({ ...v, engine: "openai" }, { defaultModel: v.advanced.model ?? "" });
  // The worker's view of the payload (JSON, then its own profile reader).
  const profile = resolveVoiceProfile(JSON.parse(JSON.stringify(e.voiceProfile)));
  return mapOpenAI(profile, { model: e.model, speed: e.speed, primaryLanguage: null, webhookMode: false }).speed;
}

/** Today's computation (v1), verbatim. */
function v1EngineSettings(v: Voice, ctx: EngineContext): EngineSettings {
  const a = v.advanced;
  const provider: RealtimeProvider = v.engine === "auto" ? "openai" : v.engine;
  const applyStyle = ctx.applyStyle !== false;
  // Style preset (V6). "warm" is empty on every engine = today, unchanged.
  // Voice v2: the preset's TEXT is its openai column on every engine (no
  // speed words); its speed travels as the pace stop (servedV1Pace).
  const preset = applyStyle ? VOICE_STYLE_PRESETS[v.style].openai : VOICE_STYLE_PRESETS.warm.openai;
  // No preset text → the tenant's line verbatim (byte-identical to today).
  const speakingStyle = preset.instruction
    ? [preset.instruction, a.speakingStyle.trim()].filter(Boolean).join(" ")
    : a.speakingStyle;
  return {
    realtimeProvider: provider,
    model: a.model ?? ctx.defaultModel,
    voice: v.voiceId,
    speed: servedV1Speed(v),
    noiseReductionLevel: v.noiseReduction,
    voiceProfile: {
      ...DEFAULT_VOICE_PROFILE,
      turnSensitivity: v.patience,
      bargeIn: v.bargeIn,
      keyTerms: v.keyTerms,
      languageHint: a.languageHint,
      voiceOverrides: a.voiceOverrides,
      minInterruptionMs: a.minInterruptionMs,
      idleHangupSec: a.idleHangupSec,
      maxDurationMin: a.maxDurationMin,
      pace: servedV1Pace(v, applyStyle),
      pronunciations: v.pronunciations,
      fillers: a.fillers,
      speakingStyle,
      languageLock: v.languageLock,
      openaiTurnMode: a.openaiTurnMode,
      openaiEagerness: a.openaiEagerness,
      openaiNoiseReduction: a.openaiNoiseReduction,
      openaiReasoning: a.openaiReasoning,
      grokReasoning: a.grokReasoning,
    },
  };
}
