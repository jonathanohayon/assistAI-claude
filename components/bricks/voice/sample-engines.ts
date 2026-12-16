// ADMIN-ONLY (imported by reception-admin-fields.ts, reached only through ReceptionVoiceModule's dynamic import()):
// which engine a listed voice sample belongs to, and how many samples each engine has by default. Moved unchanged
// from VoiceAdminFields.tsx (deleted with VoiceBrick, the follow-up PR of the voice module).
import { ANY_MODEL, DEFAULT_ENGINE_LANGUAGES } from "@/lib/engine-languages";
import { defaultEngineSampleCount } from "@/lib/voice/sample-plans";
import { catalogueIdOfSlug } from "@/lib/voice/voice-label";

export type SampleEngine = "openai" | "gemini" | "xai";

/**
 * Samples per engine under the DEFAULT engine language table, the fallback
 * when the server does not say (the server's `total` follows the stored
 * table and the samples' render model, read server-side). The default table
 * lists OpenAI under ANY_MODEL only, so the model does not change this count.
 * OpenAI: 6 voices × 4 styles × fr/he/en (72). Gemini and Grok
 * (V8c): the six recommended voices, "warm" only, fr/en (12 each) — mirror
 * of lib/voice/engine-samples.ts (server-only), pinned by a test.
 */
export const SAMPLE_TOTALS: Record<SampleEngine, number> = { openai: defaultEngineSampleCount(DEFAULT_ENGINE_LANGUAGES, ANY_MODEL), gemini: 12, xai: 12 };
/** Which engine a listed sample belongs to: our ids 2xx = Gemini, 3xx = Grok; OpenAI keys are voice names. */
export const sampleEngineOf = (voiceId: string): SampleEngine => {
  // The listed samples name a voice by SLUG (#666): its block, through the name map (no supplier name).
  const id = /^voice-\d+$/.test(voiceId) ? voiceId : (catalogueIdOfSlug(voiceId) ?? "");
  return id.startsWith("voice-2") ? "gemini" : id.startsWith("voice-3") ? "xai" : "openai";
};
