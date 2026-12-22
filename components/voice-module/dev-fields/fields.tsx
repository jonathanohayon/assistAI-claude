"use client";

// The developer fields' inputs, ported from reception's VoiceBrick (NumberField / SpeedField): the same typing
// state (the stored value shows until the user types), the same commit (blur or Enter, ./dev-edits.ts), the same
// labels / hints wiring. Colours, radius: --vm-* tokens only (voice-module.css).
import { useId, useState, type ReactNode } from "react";

import type { FieldErrorInfo } from "../field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "../FieldErrorLine";
import { FOCUS } from "../style-classes";
import type { DevLimitRange } from "../types";
import { commitLimit, commitSpeed } from "./dev-edits";

export const FIELD_LABEL = "text-xs font-semibold text-[var(--vm-text)]";
export const FIELD_HINT = "m-0 mt-0.5 text-xs leading-snug text-[var(--vm-muted)]";
export const FIELD_INPUT = `vm-field min-h-11 w-full rounded-[var(--vm-radius-field)] border border-[var(--vm-border)] bg-[var(--vm-surface)] px-3 text-sm text-[var(--vm-text)] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

/**
 * The admin block's frame (Q3, VP item 9): its title + the admin badge, then `children`. Drawn by the admin chunk
 * (./AdminFields.tsx) AND, identically, by its Suspense fallback while that chunk loads on the developer disclosure's
 * first open (./DevFields.tsx, with the loading line): the chunk's arrival moves nothing.
 */
export function AdminBlockFrame({ title, badge, below, children }: { title: string; badge: ReactNode; below: boolean; children: ReactNode }) {
  return (
    <div data-vm-dev="admin" className={below ? "border-b border-[var(--vm-border)] pb-5" : undefined}>
      <div data-vm-dev-admin className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <h4 className="m-0 text-sm font-semibold text-[var(--vm-text)]">{title}</h4>
          {badge}
        </div>
        {children}
      </div>
    </div>
  );
}

/** The admin block's loading line (the module's existing one: data-vm-admin-loading). */
export function AdminLoadingLine({ text }: { text: string }) {
  return (
    <p data-vm-admin-loading role="status" className="m-0 text-xs text-[var(--vm-muted)]">
      {text}
    </p>
  );
}

export function LimitField({
  name,
  label,
  hint,
  unit,
  range,
  value,
  disabled,
  onCommit,
  error,
}: {
  name: string;
  label: string;
  hint: string;
  unit: string;
  range: DevLimitRange;
  value: number;
  disabled?: boolean;
  onCommit: (n: number) => void;
  error?: FieldErrorInfo;
}) {
  const id = useId();
  // null while not editing → the field shows the stored value.
  const [editing, setEditing] = useState<string | null>(null);
  const draft = editing ?? String(value);
  const commit = () => {
    setEditing(null);
    const n = commitLimit(draft, value, range);
    if (n !== null) onCommit(n);
  };
  return (
    <div data-vm-dev="limit" data-vm-dev-key={name}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <p id={`${id}-hint`} className={FIELD_HINT}>
        {hint}
      </p>
      <div className="mt-1 flex items-center gap-2">
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={range.min}
          max={range.max}
          step={range.step}
          value={draft}
          disabled={disabled}
          onChange={(e) => setEditing(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            // Enter commits (clamps) the number only: submitting the site's form here would save the value from
            // before this commit (VoiceBrick NumberField).
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
          dir="ltr"
          aria-invalid={ariaInvalid(error)} data-vm-invalid={ariaInvalid(error) ? "" : undefined} aria-describedby={describedBy(`${id}-hint`, error?.domId)}
          className={`${FIELD_INPUT} tabular-nums`}
        />
        <span className="shrink-0 text-xs text-[var(--vm-muted)]">{unit}</span>
      </div>
      <FieldErrorLine error={error} />
    </div>
  );
}

export function SpeedField({
  label,
  hint,
  placeholder,
  range,
  value,
  disabled,
  onCommit,
  error,
}: {
  label: string;
  hint: string;
  placeholder: string;
  range: { min: number; max: number };
  value: number | null;
  disabled?: boolean;
  onCommit: (speed: number | null) => void;
  error?: FieldErrorInfo;
}) {
  const id = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const draft = editing ?? (value === null ? "" : String(value));
  const commit = () => {
    setEditing(null);
    const s = commitSpeed(editing, value, range);
    if (s !== undefined) onCommit(s);
  };
  return (
    <div data-vm-dev="speed">
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <p id={`${id}-hint`} className={FIELD_HINT}>
        {hint}
      </p>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        dir="ltr"
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={ariaInvalid(error)} data-vm-invalid={ariaInvalid(error) ? "" : undefined} aria-describedby={describedBy(`${id}-hint`, error?.domId)}
        onChange={(e) => setEditing(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
        className={`mt-1 ${FIELD_INPUT}`}
      />
      <FieldErrorLine error={error} />
    </div>
  );
}
