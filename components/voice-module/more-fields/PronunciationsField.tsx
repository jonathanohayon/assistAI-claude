"use client";

// « Prononciations », as VoiceBrick's Pronunciations (components/bricks/voice/VoiceBrick.tsx): the entries
// « term dit « sayAs » » with a remove button (none → no list), two inputs (40 / 80 chars, labelled for screen
// readers), « Ajouter » disabled while either is blank or at 50 entries. The input texts are local.
import { useId, useState, type ReactNode } from "react";

import type { VoicePronunciation } from "../types";
import type { FieldErrorInfo } from "../field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "../FieldErrorLine";
import { ADD_BUTTON, FOCUS, HINT, INPUT, LABEL } from "./classes";
import { PRONUNCIATION_MAX } from "./limits";
import type { MoreFieldsMessages } from "./messages";

export function PronunciationsField({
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
  value: readonly VoicePronunciation[];
  disabled?: boolean;
  onAdd: (term: string, sayAs: string) => void;
  onRemove: (term: string) => void;
  error?: FieldErrorInfo;
}) {
  const [term, setTerm] = useState("");
  const [sayAs, setSayAs] = useState("");
  const termId = useId();
  const sayId = useId();
  const add = () => {
    onAdd(term, sayAs);
    setTerm("");
    setSayAs("");
  };
  return (
    <fieldset data-vm-field="pronunciations" className="relative m-0 min-w-0 border-0 p-0">
      <legend className={LABEL}>{m.pronunciationsLabel}</legend>
      {/* Outside the legend (its text names the group): on the legend's line, at the end. */}
      {action ? <div className="absolute end-0 top-0 flex h-5 items-center">{action}</div> : null}
      <p className={HINT}>{m.pronunciationsHint}</p>
      {value.length > 0 && (
        <ul className="mt-2 space-y-1.5" data-vm-pronunciations>
          {value.map((p) => (
            <li key={p.term} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--vm-segment-bg)] ps-3 text-sm">
              <span className="min-w-0">
                <span className="font-semibold text-[var(--vm-text)]">{p.term}</span> <span className="text-[var(--vm-muted)]">{m.saidAs(p.sayAs)}</span>
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onRemove(p.term)}
                aria-label={m.remove(p.term)}
                className={`inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--vm-muted)] hover:bg-[var(--vm-surface)] disabled:cursor-not-allowed ${FOCUS}`}
              >
                <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="h-3.5 w-3.5">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2 grid grid-cols-1 gap-2 @sm:grid-cols-[1fr_1fr_auto]">
        <div className="min-w-0">
          <label htmlFor={termId} className="sr-only">
            {m.termLabel}
          </label>
          <input id={termId} value={term} maxLength={PRONUNCIATION_MAX.term} disabled={disabled} onChange={(e) => setTerm(e.currentTarget.value)} placeholder={m.termLabel} className={INPUT} aria-invalid={ariaInvalid(error)} data-vm-invalid={ariaInvalid(error) ? "" : undefined} aria-describedby={describedBy(error?.domId)} />
        </div>
        <div className="min-w-0">
          <label htmlFor={sayId} className="sr-only">
            {m.sayAsLabel}
          </label>
          <input id={sayId} value={sayAs} maxLength={PRONUNCIATION_MAX.sayAs} disabled={disabled} onChange={(e) => setSayAs(e.currentTarget.value)} placeholder={m.sayAsLabel} className={INPUT} />
        </div>
        <button type="button" onClick={add} disabled={disabled || !term.trim() || !sayAs.trim() || value.length >= PRONUNCIATION_MAX.items} className={ADD_BUTTON}>
          {m.add}
        </button>
      </div>
      <FieldErrorLine error={error} />
    </fieldset>
  );
}
