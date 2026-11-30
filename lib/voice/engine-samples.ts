// Samples of the Gemini and Grok voices (V8c), keyed by OUR catalogue id —
// the URL /api/voice/samples/<voice-2xx|3xx>/warm/<lang> names no engine.
// SERVER-ONLY. Only the recommended voices, only "warm" (the style tenants
// can pick until V6 is heard).
//
// The languages are a function of OUR engine language table (the plan is
// plan(table), lib/voice/sample-plans.ts): never a language the table
// refuses for the engine. The TTS's own limits are an EXTRA intersection
// (Grok's TTS renders no Hebrew): a language the table allows but the TTS
// cannot render is skipped and reported as `unrenderable` (admin status),
// never silently.
import type { EngineLanguages } from "@/lib/engine-languages";
import { catalogueVoice, recommendedVoices } from "@/lib/voice/catalogue";
import { GROK_TTS_LANGUAGES, renderGeminiTts, renderGrokTts, type Pcm } from "@/lib/voice/engine-tts";
import { sampleLanguagesFor } from "@/lib/voice/sample-plans";
import { SAMPLE_LANGUAGES, SAMPLE_TEXT, type SampleKey, type SampleLanguage } from "@/lib/voice/samples";

export type SampleEngine = "gemini" | "xai";

/** The languages each engine's sample TTS can render. */
export const SAMPLE_TTS_LANGUAGES: Record<SampleEngine, readonly SampleLanguage[]> = {
  gemini: SAMPLE_LANGUAGES,
  xai: GROK_TTS_LANGUAGES,
};

/** The table's languages for the engine, split into renderable and not (by its TTS). */
export function engineSampleLanguages(engine: SampleEngine, table: EngineLanguages): { languages: SampleLanguage[]; unrenderable: SampleLanguage[] } {
  const allowed = sampleLanguagesFor(engine, table);
  const tts = SAMPLE_TTS_LANGUAGES[engine];
  return { languages: allowed.filter((l) => tts.includes(l)), unrenderable: allowed.filter((l) => !tts.includes(l)) };
}

export function engineSamplePlan(engine: SampleEngine, table: EngineLanguages): SampleKey[] {
  const { languages } = engineSampleLanguages(engine, table);
  return recommendedVoices(engine).flatMap((v) => languages.map((language) => ({ voiceId: v.id, style: "warm" as const, language })));
}

/** A key of the engine plans under `table`, or null (the audio route then 404s). */
export function parseEngineSampleKey(voiceId: string, style: string, language: string, table: EngineLanguages): SampleKey | null {
  const v = catalogueVoice(voiceId);
  if (!v || (v.engine !== "gemini" && v.engine !== "xai")) return null;
  return engineSamplePlan(v.engine, table).find((k) => k.voiceId === voiceId && k.style === style && k.language === language) ?? null;
}

export async function renderEngineSample(k: SampleKey): Promise<Pcm> {
  const v = catalogueVoice(k.voiceId);
  if (!v) throw new Error(`unknown voice ${k.voiceId}`);
  const text = SAMPLE_TEXT[k.language];
  if (v.engine === "gemini") return renderGeminiTts(text, v.name);
  if (v.engine === "xai") return renderGrokTts(text, v.name, k.language);
  throw new Error(`no engine sample for ${k.voiceId}`);
}
