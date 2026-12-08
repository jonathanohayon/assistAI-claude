-- VOICE SAMPLES ARE KEYED BY THE MODEL THAT RENDERED THEM
-- (lib/voice/sample-model.ts): a new OpenAI sample records the model it was
-- rendered on; the admin view shows a sample whose recorded model is not the
-- current render model (or NULL) as stale, "rendered on another model".
-- Add-only: one NULLABLE column, no default, no data step, no backfill, no
-- index. Existing rows stay NULL = rendered on an unknown / older model.
ALTER TABLE "voice_samples" ADD COLUMN IF NOT EXISTS "render_model" text;
