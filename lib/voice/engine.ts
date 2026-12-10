// `voice` → the engine settings the worker consumes today. Pure.
//
// These are exactly the fields the worker reads to build the voice engine
// (config-fetcher → agent.ts): realtimeProvider, model, voice, speed (the
// BASE speed: the worker multiplies it by the pace factor itself),
// noiseReductionLevel and the full voiceProfile. Until worker V2 lands, the
// web keeps serving these legacy fields; they must stay byte-identical.

import { VOICE_STYLE_PRESETS, type Voice } from "@/lib/voice/contract";
import { isCallStartLanguage } from "tamara-voice/catalogue";
import { ADMIN_STYLE_MAX, mapOpenAI, resolveVoiceProfile } from "tamara-voice/engine";

import { reportVoiceContractFallback, voiceModule, type StoredVoiceRow, type VoiceV2 } from "@/lib/voice/read";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { PACE_SPEED } from "@/lib/voice/public";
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
   * false = a READ that is not a call (the « Écouter » preview's speed): a
   * stored voice that fails still gives today's v1 computation (what the
   * call itself would then serve), but NO voice_contract_fallback event is
   * written (a page view must never count as a call falling back). Default
   * true: every call path, unchanged.
   */
  reportFallback?: boolean;
  /**
   * The call's language rules already in the prompt: the effective
   * primaryLanguage and the persona's spoken languages. The v2 language
   * sentence is emitted only when it can't contradict them
   * (languageSentenceForCall). Absent = no language sentence.
   */
  callLanguage?: { primary: string; spoken: readonly string[] };
}

/** Base speed × style factor, rounded like the stored speeds (3 decimals). */
type EndPace = "very_slow" | "very_fast";
const isEndPace = (p: string): p is EndPace => p === "very_slow" || p === "very_fast";
/** Gemini / Grok: stronger than the worker's slow / fast sentences. Provisional until heard. */
export const END_PACE_WORDS: Record<EndPace, string> = {
  very_slow: "Speak very slowly and clearly, with a short pause between sentences.",
  very_fast: "Speak fast and keep every sentence short, without rushing the words.",
};

function styledSpeed(base: number, factor: number): number {
  return factor === 1 ? base : Math.round(base * factor * 1000) / 1000;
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
 * The v2 language sentence, only when it says what the prompt already says.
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
  // ONE speed form (tamara-voice callStyle): a kept v1 pace keeps today's
  // pace words / factor; an edited speed slider serves pace "normal" with the
  // speed in the instruction (gemini / xai) or the factor (openai).
  const cs = voiceModule.callStyle(stored, provider);
  if (cs.version === 0) throw new StoredMismatch();
  const pace = cs.pace;
  // The end-pace fold, exactly as today (v1EngineSettings).
  const folded = isEndPace(pace);
  const paceWords = folded && provider !== "openai" ? END_PACE_WORDS[pace as EndPace] : "";
  const styleLine = servedStyleLine(cs.instruction, languageSentenceForCall(stored, ctx.callLanguage), a.speakingStyle);
  const speakingStyle = paceWords ? [paceWords, styleLine.trim()].filter(Boolean).join(" ") : styleLine;
  const baseSpeed = styledSpeed(a.speed ?? 1, cs.speedFactor);
  const today = v1EngineSettings(v, { ...ctx, stored: null });
  return {
    ...today,
    speed: folded && provider === "openai" ? styledSpeed(baseSpeed, PACE_SPEED[pace]) : baseSpeed,
    voiceProfile: { ...today.voiceProfile, pace: folded ? "normal" : pace, speakingStyle },
  };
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
    if (ctx.reportFallback !== false) {
      reportVoiceContractFallback({
        reason: e instanceof StoredMismatch ? "stored_mismatch" : "module_threw",
        version: typeof ctx.stored.version === "number" ? ctx.stored.version : null,
        where: "engine_settings",
        ...(ctx.storedRow ? { row: ctx.storedRow } : {}),
      });
    }
    return v1EngineSettings(v, ctx);
  }
}

/**
 * The served speed of a v1 voice on `provider`: the base speed × the style
 * preset's factor, and on OpenAI the end-pace fold (V9a). THE computation
 * v1EngineSettings serves as the payload's `speed` (moved verbatim). It is
 * NOT the speed an OpenAI call speaks: the worker still multiplies it by the
 * pace factor and clamps it (servedCallSpeedOpenai below).
 * `applyStyle` false = the legacy column write (warm preset, no fold).
 */
export function servedV1Speed(v: Voice, provider: RealtimeProvider, applyStyle = true): number {
  const preset = applyStyle ? VOICE_STYLE_PRESETS[v.style][provider] : VOICE_STYLE_PRESETS.warm[provider];
  const folded = applyStyle && isEndPace(v.pace);
  const baseSpeed = styledSpeed(v.advanced.speed ?? 1, preset.speedFactor);
  return folded && provider === "openai" ? styledSpeed(baseSpeed, PACE_SPEED[v.pace]) : baseSpeed;
}

/**
 * The speed an OpenAI call served `v` really speaks: the payload this file
 * builds for it (toEngineSettings, the call path's own function: `speed` and
 * the folded voiceProfile.pace), read by tamara-voice's OWN mapOpenAI, the
 * function the worker runs (base x style factor x PACE_FACTOR, rounded to 2
 * decimals, clamped to [0.5, 1.5]). Never a second copy of the formula, so it
 * cannot drift from the call. `stored` = a connector's stored v2 voice, as the
 * inbound route passes it (lib/agent/session-config/inbound.ts
 * toEngineSettings `stored`: its v2 speed scale applies); absent = today's v1
 * computation exactly. Read by the pre-rendered opener
 * (lib/voice/reception-stored-voice.ts) and the vox « Écouter » rate
 * (lib/voice/connector-voice-view.ts). A READ, never a call: a stored voice
 * that fails gives the v1 speed (what the call then speaks) WITHOUT a
 * voice_contract_fallback event (reportFallback false).
 */
export function servedCallSpeedOpenai(v: Voice, stored: VoiceV2 | null = null): number {
  const e = toEngineSettings({ ...v, engine: "openai" }, { defaultModel: v.advanced.model ?? "", reportFallback: false, ...(stored ? { stored } : {}) });
  // The worker's view of the payload (JSON, then its own profile reader).
  const profile = resolveVoiceProfile(JSON.parse(JSON.stringify(e.voiceProfile)));
  return mapOpenAI(profile, { model: e.model, speed: e.speed, primaryLanguage: null, webhookMode: false }).speed;
}

/** Today's computation (v1), verbatim. */
function v1EngineSettings(v: Voice, ctx: EngineContext): EngineSettings {
  const a = v.advanced;
  const provider: RealtimeProvider = v.engine === "auto" ? "openai" : v.engine;
  // Style preset (V6). "warm" is empty on every engine = today, unchanged.
  const preset =
    ctx.applyStyle === false ? VOICE_STYLE_PRESETS.warm[provider] : VOICE_STYLE_PRESETS[v.style][provider];
  // V9a: the two new pace ends are FOLDED into fields the live worker reads
  // (it knows only slow / normal / fast): served pace "normal" + the factor in
  // the OpenAI speed, or a stronger sentence for Gemini / Grok. Only when
  // serving — the legacy columns keep the real pace (applyStyle: false).
  const folded = ctx.applyStyle !== false && isEndPace(v.pace);
  const paceWords = folded && provider !== "openai" ? END_PACE_WORDS[v.pace as EndPace] : "";
  // No preset text → the tenant's line verbatim (byte-identical to today).
  const styleLine = preset.instruction
    ? [preset.instruction, a.speakingStyle.trim()].filter(Boolean).join(" ")
    : a.speakingStyle;
  const speakingStyle = paceWords ? [paceWords, styleLine.trim()].filter(Boolean).join(" ") : styleLine;
  return {
    realtimeProvider: provider,
    model: a.model ?? ctx.defaultModel,
    voice: v.voiceId,
    speed: servedV1Speed(v, provider, ctx.applyStyle !== false),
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
      pace: folded ? "normal" : v.pace,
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
