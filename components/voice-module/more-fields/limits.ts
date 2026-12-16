// The « Plus de réglages » fields' limits and list helpers, COPIED from components/bricks/voice/voice-ui.ts
// (KEY_TERM_MAX, PRONUNCIATION_MAX, addKeyTerm, addPronunciation) and the slider ranges VoiceBrick uses
// (components/bricks/voice/VoiceBrick.tsx MoreSettings: patience 1..5, noise 1..10). The module is standalone, so it
// keeps its own copy; scripts/tests/voice-module-more-fields.test.ts pins every value and result to the originals.
import type { VoicePronunciation } from "../types";

export const PATIENCE_RANGE = { min: 1, max: 5 } as const;
export const NOISE_RANGE = { min: 1, max: 10 } as const;
export const KEY_TERM_MAX = { items: 50, length: 40 } as const;
export const PRONUNCIATION_MAX = { items: 50, term: 40, sayAs: 80 } as const;

/**
 * What a control shows when its capability is on but the site sent no value: the stored defaults
 * (components/bricks/voice/voice-client.ts CLIENT_DEFAULT_VOICE: patience 3 → 3 on screen, bargeIn true,
 * languageLock false, noiseReduction 8, empty lists). Display only: nothing is written until the user edits.
 */
export const FIELD_FALLBACK = { patience: 3, bargeIn: true, languageLock: false, noiseReduction: 8 } as const;

/**
 * The patience slider shows the STORED scale flipped (the draft is the v2 profile: 1 waits longest … 5 answers
 * soonest; on screen 1 = answers quickly … 5 = waits longest). Copied from voice-ui.ts patienceToScreen /
 * screenToPatience (pinned by scripts/tests/voice-module-more-fields.test.ts).
 */
export const patienceToScreen = (patience: number): number => 6 - patience;
export const screenToPatience = (screen: number): number => 6 - screen;

/** Trimmed, capped, no case-insensitive duplicates, max count (voice-ui.ts addKeyTerm). */
export function addKeyTerm(terms: readonly string[], raw: string): string[] {
  const v = raw.trim().slice(0, KEY_TERM_MAX.length);
  if (!v || terms.length >= KEY_TERM_MAX.items) return [...terms];
  if (terms.some((t) => t.toLowerCase() === v.toLowerCase())) return [...terms];
  return [...terms, v];
}

/** voice-ui.ts addPronunciation: the same list back (same reference) when nothing is added. */
export function addPronunciation(list: readonly VoicePronunciation[], term: string, sayAs: string): readonly VoicePronunciation[] {
  const t = term.trim().slice(0, PRONUNCIATION_MAX.term);
  const s = sayAs.trim().slice(0, PRONUNCIATION_MAX.sayAs);
  if (!t || !s || list.length >= PRONUNCIATION_MAX.items) return list;
  // Same term again replaces its pronunciation.
  return [...list.filter((p) => p.term.toLowerCase() !== t.toLowerCase()), { term: t, sayAs: s }];
}
