// The PURE core of the ENGINE × LANGUAGE guard on a served voice: the
// decision (languageGuard, lib/engine-language-guard.ts) applied to the voice
// a call is about to serve. No I/O: the call path's wrapper
// (lib/engine-language-guard-load.ts guardCallLanguage) reads the table,
// logs and alerts around it; the voice picker (lib/voice/inbound-call-voice.ts)
// runs it with the same table, so the picker and the call can't disagree.

import type { CallPath } from "@/lib/engine-override";
import { languageGuard, type LanguageGuard } from "@/lib/engine-language-guard";
import type { EngineLanguages } from "@/lib/engine-languages";
import { honouredOptions } from "@/lib/engine-resolve";
import { defaultOpenaiModel, openaiRetiringMappedVoice, openaiServedVoice, servedModelOn } from "@/lib/openai-latest-model";
import { voiceEngineOf } from "@/lib/voice/choice";
import type { Voice } from "@/lib/voice/contract";
import type { LanguageFallbackTarget } from "@/lib/voice/language-fallback-voice";

export type GuardedVoiceInput = {
  path: CallPath;
  /** The voice the call is about to serve (after the engine override). */
  voice: Voice;
  language: string;
  openaiModel: string;
  languages: EngineLanguages;
  /** The served voice on the fallback engine. */
  remap: (fb: LanguageFallbackTarget) => Voice;
};

export type GuardedVoice = { voice: Voice; guard: LanguageGuard };

export function languageGuardedVoice(input: GuardedVoiceInput): GuardedVoice {
  const engine = voiceEngineOf(input.voice);
  const guard = languageGuard({
    engine,
    // The model the call would really run on: on OpenAI the default marker is the latest offered.
    model: servedModelOn(engine, input.voice.advanced.model ?? input.openaiModel),
    // Rule (d) BEFORE the guard decides (lib/openai-latest-model.ts): every OpenAI
    // candidate is the SERVED model (a retiring id → the latest), so the guard
    // never picks a retiring id and its decision is final (the served-engine
    // step after it never moves a fallback it chose).
    openaiModel: servedModelOn("openai", input.openaiModel),
    openaiDefaultModel: fallbackOpenaiDefault(input.path),
    language: input.language,
    languages: input.languages,
    honoured: honouredOptions(input.path === "inbound" ? "reception" : "sales"),
  });
  if (guard.kind !== "fallback") return { voice: servedOn(input.path, input.voice), guard };
  return { voice: servedOn(input.path, input.remap({ engine: guard.engine, model: guard.model })), guard };
}

/**
 * OpenAI's default model as the ENGINE × LANGUAGE fallback's second OpenAI
 * candidate, on EVERY path: the latest offered (lib/openai-latest-model.ts
 * defaultOpenaiModel; fail-open: the legacy column default + one alert).
 * Sales used the legacy id itself; since 2026-12-16 that id is on the
 * retiring list (rule (d)), so it is mapped HERE, before the guard decides:
 * the guard never picks a retiring id. `path` kept for the callers.
 */
export function fallbackOpenaiDefault(path: CallPath): string {
  void path;
  return defaultOpenaiModel();
}

/**
 * The model by the SERVED engine, the last step of an INBOUND voice (VP
 * 2026-12-08, lib/openai-latest-model.ts): served on OpenAI with the default
 * model → the supplier's latest offered one; on Gemini / Grok, or an explicit
 * model → the same voice (today's bytes). Sales paths: only a listed retiring
 * realtime id is mapped (VP 2026-12-16, lib/openai-latest-model.ts rule (d):
 * an override / fallback / env model OpenAI shuts down); any other sales
 * voice is the same object (today's bytes).
 */
export function servedOn(path: CallPath, voice: Voice): Voice {
  return path === "inbound" ? openaiServedVoice(voice) : openaiRetiringMappedVoice(voice);
}
