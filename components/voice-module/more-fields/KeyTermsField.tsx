"use client";

// « Mots à bien reconnaître », as VoiceBrick's KeyTerms (components/bricks/voice/VoiceBrick.tsx): the terms as
// removable chips (none → no list), one input (max 40 chars, disabled at 50 terms, Enter adds), « Ajouter »
// disabled while the input is blank. The input text is local; the list is the draft's.
import { useId, useState, type ReactNode } from "react";

import type { FieldErrorInfo } from "../field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "../FieldErrorLine";
import { ADD_BUTTON, FOCUS, HINT, INPUT, LABEL } from "./classes";
import { KEY_TERM_MAX } from "./limits";
import type { MoreFieldsMessages } from "./messages";

export function KeyTermsField({
  m,
  value,
  disabled,
  onAdd,
  onRemove,
  error,
  action,
}: {
  /** Q3: this field's own « Réinitialiser » (to the saved value), in its label row; absent = none. */
  action?: ReactNode;
  m: MoreFieldsMessages;
  value: readonly string[];
  disabled?: boolean;
  /** The raw input; the edit trims / caps / dedupes (./edits.ts). */
  onAdd: (raw: string) => void;
  onRemove: (term: string) => void;
  error?: FieldErrorInfo;
}) {
  const [text, setText] = useState("");
  const id = useId();
  const add = () => {
    onAdd(text);
    setText("");
  };
  return (
    <div data-vm-field="keyTerms">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className={LABEL}>
          {m.keyTermsLabel}
        </label>
        {action}
      </div>
      <p className={HINT}>{m.keyTermsHint}</p>
      {value.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2" data-vm-key-terms>
          {value.map((term) => (
            <li key={term} className="inline-flex items-center gap-1 rounded-full border border-[var(--vm-border)] bg-[var(--vm-segment-bg)] ps-3 text-sm text-[var(--vm-text)]">
              {term}
              <button
                type="button"
                disabled={disabled}
                onClick={() => onRemove(term)}
                aria-label={m.remove(term)}
                className={`inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[var(--vm-muted)] hover:bg-[var(--vm-surface)] disabled:cursor-not-allowed ${FOCUS}`}
              >
                <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3.5 w-3.5">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* Narrow: « Ajouter » goes under the field, so its example is never cut. */}
      <div className="mt-2 flex flex-wrap gap-2">
        <input
          id={id}
          value={text}
          maxLength={KEY_TERM_MAX.length}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={m.keyTermsPlaceholder}
          aria-invalid={ariaInvalid(error)}
          data-vm-invalid={ariaInvalid(error) ? "" : undefined}
          aria-describedby={describedBy(error?.domId)}
          disabled={disabled || value.length >= KEY_TERM_MAX.items}
          className={`grow basis-52 ${INPUT}`}
        />
        <button type="button" onClick={add} disabled={disabled || !text.trim()} className={ADD_BUTTON}>
          {m.add}
        </button>
      </div>
      <FieldErrorLine error={error} />
    </div>
  );
}
