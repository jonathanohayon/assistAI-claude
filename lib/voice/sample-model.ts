// THE model OpenAI voice samples are rendered on, and the stale rule.
// SERVER-ONLY (reads tamara-voice's catalogue through lib/openai-latest-model.ts).
//
// The render model is OpenAI's default model, read, never typed: the offered
// latest (lib/openai-latest-model.ts defaultOpenaiModel(), which is
// latestOpenaiModel() and fails open to today's legacy id + one deduplicated
// admin alert when the catalogue offers none). The engine language table is
// asked about the SAME model (lib/voice/sample-plans.ts takes it as an
// argument). Gemini / Grok samples are TTS renders, not keyed by a model:
// unchanged, never stale.
//
// STALE (lib/voice/sample-engines.ts sampleIsStale): an OpenAI sample whose recorded render model (voice_samples.render_model)
// is not the current render model, or NULL (rendered before the column: an
// unknown / older model). A stale sample STILL PLAYS to tenants (no silence);
// the admin samples view shows it as "rendered on another model" and the
// admin's generate run (only on an explicit click) re-renders and replaces
// it. Nothing renders automatically: no cron, no deploy hook, no lazy render
// on a read.

import { defaultOpenaiModel } from "@/lib/openai-latest-model";

/** The model an OpenAI sample is rendered on now (the offered latest). Never throws. */
export function sampleRenderModel(): string {
  return defaultOpenaiModel();
}
