// Class strings of the « Plus de réglages » fields. Colours ONLY through bare --vm-* tokens (../voice-module.css);
// no literal, no fallback.
export const FOCUS = "focus-visible:focus-ring";
export const LABEL = "m-0 text-sm font-semibold text-[var(--vm-text)]";
export const HINT = "mt-0.5 text-xs leading-relaxed text-[var(--vm-muted)]";
/** A text input (key terms, pronunciations). */
export const INPUT = `min-h-11 w-full min-w-0 rounded-xl border border-[var(--vm-border)] bg-[var(--vm-surface)] px-3 text-sm text-[var(--vm-text)] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
/** « Ajouter ». */
export const ADD_BUTTON = `min-h-11 shrink-0 cursor-pointer rounded-xl border border-[var(--vm-border)] bg-[var(--vm-surface)] px-4 text-sm font-semibold text-[var(--vm-text)] hover:border-[var(--vm-accent)] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
