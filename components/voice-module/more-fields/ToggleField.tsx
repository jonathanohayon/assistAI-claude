"use client";

// An on / off field with its label and the hint for the CURRENT state (barge-in, language lock), as VoiceBrick's
// ToggleRow (components/bricks/controls.tsx). The module is standalone, so it cannot render THE app switch
// (components/bricks/Switch.tsx), and a second role="switch" is refused by scripts/tests/switch-one-component.test.ts:
// the control is a NATIVE checkbox (keyboard + checked state for free), drawn as a track and a knob by its sibling
// spans (peer-checked), the knob mirrored in right-to-left. The label's text is part of the target.
import { useId } from "react";

import { FOCUS, HINT, LABEL } from "./classes";

export function ToggleField({
  field,
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  field: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div data-vm-field={field} className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className={`${LABEL} cursor-pointer`}>
          {label}
        </label>
        <p id={hintId} className={HINT}>
          {hint}
        </p>
      </div>
      <span className="relative mt-0.5 inline-flex h-6 w-11 shrink-0">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(e) => onChange(e.currentTarget.checked)}
          className={`peer absolute inset-0 z-10 m-0 h-6 w-11 cursor-pointer appearance-none rounded-full bg-transparent disabled:cursor-not-allowed ${FOCUS}`}
        />
        <span
          aria-hidden
          className="block h-6 w-11 rounded-full bg-[var(--vm-muted)] transition-colors duration-200 peer-checked:bg-[var(--vm-accent)] peer-disabled:opacity-50 motion-reduce:transition-none"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute start-0.5 top-0.5 block h-5 w-5 rounded-full bg-[var(--vm-surface)] transition-transform duration-200 peer-checked:translate-x-5 motion-reduce:transition-none rtl:peer-checked:-translate-x-5"
        />
      </span>
    </div>
  );
}
