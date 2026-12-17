"use client";

// Q3 (VP item 5c): the small controls of « what changed ». Hook-free; colours only through --vm-* tokens.
//   ResetControl: a control's own « Réinitialiser » (back to the SAVED value, ./saved-diff.ts), drawn in that
//     control's label row. Its visible text is the pace's word (« Réinitialiser »), its accessible name says which
//     control (« Réinitialiser Chaleur »: the visible word is in the name). A 44 px target that does NOT grow the
//     label row (negative block margins): it appears on the user's own edit without moving the controls below.
//   ModifiedMark: the « Modifié » of a DISCLOSURE (« Plus de réglages », « Réglages développeur »): WHERE the unsaved
//     changes are while it is closed, which the site's save bar (« Modifications non enregistrées ») does not say.
import { FOCUS } from "./style-classes";
import type { VmSection } from "./saved-diff";

export function ResetControl({ control, text, name, disabled, onReset }: { control: string; text: string; name: string; disabled?: boolean; onReset: () => void }) {
  return (
    <button
      type="button"
      data-vm-reset={control}
      aria-label={name}
      disabled={disabled}
      onClick={onReset}
      className={`-my-3 inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-lg px-1 text-xs font-semibold text-[var(--vm-accent)] underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
    >
      {text}
    </button>
  );
}

export function ModifiedMark({ section, text }: { section: VmSection; text: string }) {
  return (
    <span data-vm-modified={section} className="inline-flex shrink-0 items-center rounded-full border border-[var(--vm-border)] px-1.5 py-px text-[10px] font-semibold uppercase leading-4 tracking-wide text-[var(--vm-muted)]">
      {text}
    </span>
  );
}
