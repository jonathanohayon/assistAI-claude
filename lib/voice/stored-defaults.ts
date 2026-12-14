// SERVER-ONLY: the STORED forms of the default and the recommended voices:
// OpenAI voice names, what the legacy columns, the stored voice and the
// sample store hold. A browser never gets them (issue #666): it gets the
// same voices as slugs (lib/voice/public.ts DEFAULT_VOICE_SLUG /
// RECOMMENDED_VOICE_SLUGS; scripts/tests/voice-slugs.test.ts pins the two).
// Moved out of lib/voice/public.ts, which client code imports.

/** The default voice, as stored. */
export const DEFAULT_VOICE_ID = "marin";

/** Recommended voices, 3 female + 3 male, interleaved (the samples' plan), as stored. */
export const RECOMMENDED_VOICE_IDS = ["marin", "cedar", "coral", "ballad", "sage", "ash"] as const;
