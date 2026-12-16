// Pure edits of the « Plus de réglages » fields: the next draft + the exact edit kind (one kind per capability).
// Each mirrors what VoiceBrick's own control hands its apply() (components/bricks/voice/VoiceBrick.tsx level 2):
// the slider's value, the toggle's next state, the list after an add / a remove. `null` = nothing changed
// (VoiceBrick does not call onChange then either).
import type { VoiceModuleDraft, VoiceModuleEdit, VoicePronunciation } from "../types";
import { addKeyTerm, addPronunciation, NOISE_RANGE, PATIENCE_RANGE, screenToPatience } from "./limits";

export type FieldEditResult = readonly [VoiceModuleDraft, VoiceModuleEdit];

const inRange = (n: number, r: { min: number; max: number }) => Number.isInteger(n) && n >= r.min && n <= r.max;

/** The patience slider, from its value AS SHOWN (1 = answers quickly … 5 = waits longest) to the stored v2 scale. */
export const editPatience = (value: VoiceModuleDraft, screen: number): FieldEditResult | null =>
  inRange(screen, PATIENCE_RANGE) ? [{ ...value, patience: screenToPatience(screen) }, { kind: "patience" }] : null;

export const editBargeIn = (value: VoiceModuleDraft, on: boolean): FieldEditResult => [{ ...value, bargeIn: on }, { kind: "bargeIn" }];

export const editLanguageLock = (value: VoiceModuleDraft, on: boolean): FieldEditResult => [{ ...value, languageLock: on }, { kind: "languageLock" }];

export const editNoise = (value: VoiceModuleDraft, level: number): FieldEditResult | null =>
  inRange(level, NOISE_RANGE) ? [{ ...value, noiseReduction: level }, { kind: "noise" }] : null;

/** « Ajouter »: VoiceBrick's KeyTerms calls onChange only when the list grew. */
export function editAddKeyTerm(value: VoiceModuleDraft, raw: string): FieldEditResult | null {
  const list = value.keyTerms ?? [];
  const next = addKeyTerm(list, raw);
  return next.length !== list.length ? [{ ...value, keyTerms: next }, { kind: "keyTerms" }] : null;
}

export const editRemoveKeyTerm = (value: VoiceModuleDraft, term: string): FieldEditResult => [
  { ...value, keyTerms: (value.keyTerms ?? []).filter((x) => x !== term) },
  { kind: "keyTerms" },
];

/** « Ajouter »: VoiceBrick's Pronunciations calls onChange only when the list changed (a new reference). */
export function editAddPronunciation(value: VoiceModuleDraft, term: string, sayAs: string): FieldEditResult | null {
  const list: readonly VoicePronunciation[] = value.pronunciations ?? [];
  const next = addPronunciation(list, term, sayAs);
  return next !== list ? [{ ...value, pronunciations: next }, { kind: "pronunciations" }] : null;
}

export const editRemovePronunciation = (value: VoiceModuleDraft, term: string): FieldEditResult => [
  { ...value, pronunciations: (value.pronunciations ?? []).filter((x) => x.term !== term) },
  { kind: "pronunciations" },
];
