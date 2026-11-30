// Which languages a voice SAMPLE may exist in, per engine: OUR engine
// language table (lib/engine-languages.ts, admin-editable) decides, exactly
// as it decides for the calls. A sample never exists (is never planned,
// never served) for an (engine, language) pair the product refuses at save
// (VP: "a sample for a pairing we refuse at save is a lie in waiting").
// PURE and CLIENT-SAFE: no lib/db, no env, no voice catalogue.
//
// The model: the one the engine's calls run on by default
// (REALTIME_PROVIDER_MODEL: OpenAI's default model, the samples' own render
// model; Gemini / Grok = the worker's env model), through the call path's
// own predicate (lib/engine-language-guard.ts speaksOn).

import type { EngineLanguages } from "@/lib/engine-languages";
import { speaksOn } from "@/lib/engine-language-guard";
import { REALTIME_PROVIDER_MODEL, type RealtimeProvider } from "@/lib/realtime-provider";
import { SAMPLE_LANGUAGES, type SampleLanguage } from "@/lib/voice/public";
import { samplePlan, type SampleKey } from "@/lib/voice/samples";

/** Does the table let a sample exist for this engine in this language? */
export function sampleAllowed(engine: RealtimeProvider, language: string, table: EngineLanguages): boolean {
  return speaksOn(engine, REALTIME_PROVIDER_MODEL[engine], language, table);
}

/** SAMPLE_LANGUAGES ∩ the languages the table says the engine speaks (stable order). */
export function sampleLanguagesFor(engine: RealtimeProvider, table: EngineLanguages): SampleLanguage[] {
  return SAMPLE_LANGUAGES.filter((l) => sampleAllowed(engine, l, table));
}

/** The default engine's plan: recommended voices × styles × the languages the table allows. */
export function defaultEngineSamplePlan(table: EngineLanguages): SampleKey[] {
  return samplePlan(sampleLanguagesFor("openai", table));
}
