// SERVER-ONLY (issue #666): the OpenAI voices by their SUPPLIER names — the
// gender table, their order (the catalogue's first block, voice-101 + i) and
// the legacy-name → catalogue-id map. Built from the catalogue's ONE list
// (lib/voice/supplier-voices.json). A client module never imports this file
// (scripts/tests/voice-slugs.test.ts checks every module a client page can
// reach; the built-output scan flags a supplier voice name as an object key or
// a string literal in any chunk). The browser knows these voices by SLUG only
// (lib/voice/public.ts VOICE_SLUG_GENDER / VOICE_SLUGS).
import SUPPLIER_VOICES from "@/lib/voice/supplier-voices.json";

import type { VoiceGender } from "@/lib/voice/public";

/** Gender of each OpenAI voice, by its supplier name, in catalogue order — the ONE table (lib/voice-tuning re-exports it). */
export const VOICE_GENDER: Record<string, VoiceGender> = Object.fromEntries((SUPPLIER_VOICES.openai as [string, VoiceGender][]).map(([name, g]) => [name, g]));

/** The OpenAI voice names, in catalogue order (voice-101, 102…). */
export const VOICE_IDS: string[] = Object.keys(VOICE_GENDER);

/**
 * Our catalogue id of a LEGACY stored voice (what the legacy columns hold):
 * voice-101 + its place in VOICE_IDS, which IS the catalogue's first block
 * (lib/voice/catalogue.ts builds it from VOICE_IDS; scripts/tests/voice-choice.test.ts
 * checks they agree). null for anything else.
 */
export function legacyVoiceCatalogueId(name: string): string | null {
  const i = VOICE_IDS.indexOf(name);
  return i < 0 ? null : `voice-${101 + i}`;
}
