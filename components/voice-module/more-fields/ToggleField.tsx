"use client";

// An on / off field with its label and the hint for the CURRENT state (barge-in, language lock), as VoiceBrick's
// ToggleRow (components/bricks/controls.tsx): the label and the hint as text, the module's own switch (../Switch.tsx,
// role="switch") named by the label and described by the hint.
import { useId, type ReactNode } from "react";

import type { FieldErrorInfo } from "../field-errors";
import { describedBy, FieldErrorLine } from "../FieldErrorLine";
import { Switch } from "../Switch";
import { HINT, LABEL } from "./classes";

export interface ToggleFieldProps {
  field: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  /** A refused save names this setting (../field-errors.ts). */
  error?: FieldErrorInfo;
  /** Q3: this field's own « Réinitialiser » (to the saved value), in its label row; absent = none. */
  action?: ReactNode;
}

/** Hook-free view (the ids come from ToggleField), so a unit can walk it and press its switch. */
export function ToggleFieldView({ field, label, hint, checked, disabled, onChange, labelId, hintId, error, action }: ToggleFieldProps & { labelId: string; hintId: string }) {
  return (
    <div data-vm-field={field} className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <p id={labelId} className={LABEL}>
            {label}
          </p>
          {action}
        </div>
        <p id={hintId} className={HINT}>
          {hint}
        </p>
        <FieldErrorLine error={error} />
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next)}
        aria-labelledby={labelId}
        aria-describedby={describedBy(hintId, error?.domId)}
        {...(error ? { "aria-invalid": true as const } : {})}
      />
    </div>
  );
}

export function ToggleField(props: ToggleFieldProps) {
  const labelId = useId();
  const hintId = useId();
  return <ToggleFieldView {...props} labelId={labelId} hintId={hintId} />;
}
