// Which languages a voice SAMPLE may exist in, per engine: OUR engine
// language table (lib/engine-languages.ts, admin-editable) decides, exactly
// as it decides for the calls. A sample never exists (is never planned,
// never served) for an (engine, language) pair the product refuses at save
// (VP: "a sample for a pairing we refuse at save is a lie in waiting").
// PURE and CLIENT-SAFE: no lib/db, no env, no voice catalogue.
//
// The model: OpenAI = the samples' own render model, PASSED IN by the caller
// (server callers: lib/voice/sample-model.ts sampleRenderModel(), the offered
// latest, read from the catalogue; never a typed id): the table is asked
// about the model the samples are rendered on. Gemini / Grok = the worker's
// env model (REALTIME_PROVIDER_MODEL), unchanged. Through the call path's
// own predicate (lib/engine-language-guard.ts speaksOn). The overloads make
// the OpenAI model REQUIRED whenever the engine may be OpenAI.

import type { EngineLanguages } from "@/lib/engine-languages";
import { speaksOn } from "@/lib/engine-language-guard";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "@/lib/realtime-provider";
import { RECOMMENDED_VOICE_SLUGS, SAMPLE_LANGUAGES, VOICE_STYLES, type SampleLanguage } from "@/lib/voice/public";

type EnvEngine = Exclude<RealtimeProvider, "openai">;

const modelOn = (engine: RealtimeProvider, openaiModel: string | undefined): string => {
  if (engine !== "openai") return REALTIME_PROVIDER_MODEL[engine];
  if (!openaiModel) throw new Error("sample plans: the OpenAI render model is required");
  return openaiModel;
};

/** Does the table let a sample exist for this engine in this language? (`openaiModel`: the samples' render model.) */
export function sampleAllowed(engine: EnvEngine, language: string, table: EngineLanguages): boolean;
export function sampleAllowed(engine: RealtimeProvider, language: string, table: EngineLanguages, openaiModel: string): boolean;
export function sampleAllowed(engine: RealtimeProvider, language: string, table: EngineLanguages, openaiModel?: string): boolean {
  return speaksOn(engine, modelOn(engine, openaiModel), language, table);
}

/** SAMPLE_LANGUAGES ∩ the languages the table says the engine speaks (stable order). */
export function sampleLanguagesFor(engine: EnvEngine, table: EngineLanguages): SampleLanguage[];
export function sampleLanguagesFor(engine: RealtimeProvider, table: EngineLanguages, openaiModel: string): SampleLanguage[];
export function sampleLanguagesFor(engine: RealtimeProvider, table: EngineLanguages, openaiModel?: string): SampleLanguage[] {
  const model = modelOn(engine, openaiModel);
  return SAMPLE_LANGUAGES.filter((l) => speaksOn(engine, model, l, table));
}

/**
 * How many samples the default engine's plan holds (recommended voices ×
 * styles × the languages the table allows on `openaiModel`), WITHOUT the plan:
 * the plan's keys are the stored voice names (server-only,
 * lib/voice/default-sample-plan.ts, #666); the admin screen needs the count.
 */
export function defaultEngineSampleCount(table: EngineLanguages, openaiModel: string): number {
  return RECOMMENDED_VOICE_SLUGS.length * VOICE_STYLES.length * sampleLanguagesFor("openai", table, openaiModel).length;
}
