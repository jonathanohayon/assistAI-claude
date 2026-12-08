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
import { defaultOpenaiModel } from "@/lib/openai-latest-model";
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
  const guard = languageGuard({
    engine: voiceEngineOf(input.voice),
    model: input.voice.advanced.model ?? input.openaiModel,
    openaiModel: input.openaiModel,
    openaiDefaultModel: defaultOpenaiModel(),
    language: input.language,
    languages: input.languages,
    honoured: honouredOptions(input.path === "inbound" ? "reception" : "sales"),
  });
  if (guard.kind !== "fallback") return { voice: input.voice, guard };
  return { voice: input.remap({ engine: guard.engine, model: guard.model }), guard };
}
