"use client";

// A 1..N slider with a hint and its two end words (patience, noise), as VoiceBrick's Slider
// (components/bricks/voice/VoiceBrick.tsx): native range, step 1, aria-valuetext « n / max ».
import { useId, type ReactNode } from "react";

import type { FieldErrorInfo } from "../field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "../FieldErrorLine";
import { FOCUS, HINT, LABEL } from "./classes";

export function RangeField({
  field,
  label,
  hint,
  min,
  max,
  value,
  minLabel,
  maxLabel,
  disabled,
  onChange,
  error,
  action,
}: {
  /** Q3: this field's own « Réinitialiser » (to the saved value), in its label row; absent = none. */
  action?: ReactNode;
  field: string;
  label: string;
  hint: string;
  min: number;
  max: number;
  value: number;
  minLabel: string;
  maxLabel: string;
  disabled?: boolean;
  onChange: (v: number) => void;
  error?: FieldErrorInfo;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div data-vm-field={field}>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {action}
      </div>
      <p id={hintId} className={HINT}>
        {hint}
      </p>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        disabled={disabled}
        aria-invalid={ariaInvalid(error)}
        data-vm-invalid={ariaInvalid(error) ? "" : undefined}
        aria-describedby={describedBy(hintId, error?.domId)}
        aria-valuetext={`${value} / ${max}`}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        className={`mt-3 h-11 w-full cursor-pointer accent-[var(--vm-accent)] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
      />
      <div className="flex justify-between text-xs text-[var(--vm-muted)]">
        <span>{minLabel}</span>
        <span>{maxLabel}</span>
      </div>
      <FieldErrorLine error={error} />
    </div>
  );
}
