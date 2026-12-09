// The focus signs 90-focus-visible measures below 3:1 today (step 1 of the
// focus-style migration, VP decision 09/12), per element key (focus-measure.ts
// targetOf: tag, role, type, first classes, href without locale; the label is
// not in the key, so fr and he share it). `count` = the most elements with
// that key failing on the measured pages, in one locale.
// area: the area PR that fixes it (toggles / fields / gradient-headers / other).
// This list can only SHRINK (condition 5): an entry above its step-1 count
// (STEP1_BASELINE in the suite) needs `reason`, AND the PR body must say why
// (the suite can only check that the field is there).
// Data only: no import.

export type FocusArea = "toggles" | "fields" | "gradient-headers" | "other";
export type KnownFocusSign = { key: string; area: FocusArea; count: number; reason?: string };

export const KNOWN_FOCUS_SIGNS: KnownFocusSign[] = [];
