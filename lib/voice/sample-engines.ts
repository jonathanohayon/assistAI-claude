// Admin status of the sample renderers per engine (V8c): is the key the
// render path reads set, under which env var NAME, and how many samples are
// ready. SERVER-ONLY. NEVER a key value — booleans and variable names only.
//
// Every plan is a function of OUR engine language table (plan(table)): a
// sample never exists for an (engine, language) pair the table refuses.
//   total        the plan's size under the table;
//   ready        stored samples of the plan;
//   orphaned     stored samples of the engine for a pair the table now
//                refuses: NEVER served (servableSamples), kept (no data step);
//   unrenderable languages the table allows but the engine's sample TTS
//                cannot render (Grok: Hebrew): skipped, said here.
import type { EngineLanguages } from "@/lib/engine-languages";
import { catalogueVoice } from "@/lib/voice/catalogue";
import { engineSampleLanguages, engineSamplePlan } from "@/lib/voice/engine-samples";
import { defaultEngineSamplePlan, sampleAllowed } from "@/lib/voice/sample-plans";
import type { SampleKey, SampleLanguage } from "@/lib/voice/samples";

export type SampleRenderEngine = "openai" | "gemini" | "xai";

/** Environment variables as read (process.env, or a plain record in tests). */
export type EnvVars = Record<string, string | undefined>;
export const SAMPLE_RENDER_ENGINES: readonly SampleRenderEngine[] = ["openai", "gemini", "xai"];

/**
 * The variables each render path reads, in its order (the first one set
 * wins): lib/greeting-render.ts (OpenAI), lib/voice/engine-tts.ts (Gemini, Grok).
 */
const KEY_ENV: Record<SampleRenderEngine, readonly string[]> = {
  openai: ["OPENAI_API_KEY"],
  gemini: ["GOOGLE_API_KEY", "GEMINI_API_KEY"],
  xai: ["XAI_API_KEY"],
};

export interface EngineSampleStatus {
  keySet: boolean;
  /** The variable to set (or the one in use). A NAME, never a value. */
  env: string;
  ready: number;
  total: number;
  /** Stored samples for a pair the table refuses (never served, not deleted). */
  orphaned: number;
  /** Languages the table allows but this engine's sample TTS cannot render. */
  unrenderable: SampleLanguage[];
}

export function sampleKeyStatus(engine: SampleRenderEngine, env: EnvVars = process.env): { keySet: boolean; env: string } {
  const names = KEY_ENV[engine];
  const set = names.find((n) => (env[n] ?? "").trim().length > 0);
  return { keySet: Boolean(set), env: set ?? names[0] };
}

export function enginePlan(engine: SampleRenderEngine, table: EngineLanguages): SampleKey[] {
  return engine === "openai" ? defaultEngineSamplePlan(table) : engineSamplePlan(engine, table);
}

/** The engine a stored sample belongs to: Gemini / Grok samples are keyed by our id, OpenAI ones by voice name. */
export function sampleKeyEngine(voiceId: string): SampleRenderEngine {
  const e = catalogueVoice(voiceId)?.engine;
  return e === "gemini" || e === "xai" ? e : "openai";
}

/** May this stored sample be served? Only when the table allows its (engine, language) pair. */
export function sampleServable(k: Pick<SampleKey, "voiceId" | "language">, table: EngineLanguages): boolean {
  return sampleAllowed(sampleKeyEngine(k.voiceId), k.language, table);
}

/** The stored samples that may be served under `table` (orphans dropped). */
export function servableSamples<K extends Pick<SampleKey, "voiceId" | "language">>(available: readonly K[], table: EngineLanguages): K[] {
  return available.filter((k) => sampleServable(k, table));
}

export function sampleEngineStatus(
  available: ReadonlyArray<Pick<SampleKey, "voiceId" | "style" | "language">>,
  table: EngineLanguages,
  env: EnvVars = process.env,
): Record<SampleRenderEngine, EngineSampleStatus> {
  const have = new Set(available.map((k) => `${k.voiceId}/${k.style}/${k.language}`));
  const out = {} as Record<SampleRenderEngine, EngineSampleStatus>;
  for (const e of SAMPLE_RENDER_ENGINES) {
    const plan = enginePlan(e, table);
    out[e] = {
      ...sampleKeyStatus(e, env),
      ready: plan.filter((k) => have.has(`${k.voiceId}/${k.style}/${k.language}`)).length,
      total: plan.length,
      orphaned: available.filter((k) => sampleKeyEngine(k.voiceId) === e && !sampleServable(k, table)).length,
      unrenderable: e === "openai" ? [] : engineSampleLanguages(e, table).unrenderable,
    };
  }
  return out;
}
