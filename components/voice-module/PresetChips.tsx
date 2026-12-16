"use client";

// The style PRESET chips (Chaleureux / Professionnel / Dynamique / Posé): a radio group of chips, one tab stop,
// arrows move and select (cf. components/bricks/controls.tsx ChipGroup). Hook-free: no id, the group is named by
// aria-label. Colours only through the module's CSS variables.
import type { ReactNode } from "react";

import type { FieldErrorInfo } from "./field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "./FieldErrorLine";
import { radioKeys } from "./radio-keys";
import { LABEL, FOCUS } from "./style-classes";
import { STYLE_PRESET_IDS, type StylePresetId } from "./types";

export function PresetChips({
  label,
  labels,
  value,
  rtl,
  disabled,
  badge,
  onPick,
  error,
}: {
  label: string;
  labels: Record<StylePresetId, string>;
  value: StylePresetId | null;
  rtl: boolean;
  disabled?: boolean;
  badge?: ReactNode;
  onPick: (preset: StylePresetId) => void;
  /** A refused save names the style (./field-errors.ts). */
  error?: FieldErrorInfo;
}) {
  // One tab stop: the selected chip, or the first one when none is.
  const tabStop = value ?? STYLE_PRESET_IDS[0];
  return (
    <div data-vm-presets>
      <div className="flex items-center gap-2">
        <p className={LABEL}>{label}</p>
        {badge}
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        aria-invalid={ariaInvalid(error)}
        data-vm-invalid={ariaInvalid(error) ? "" : undefined}
        aria-describedby={describedBy(error?.domId)}
        onKeyDown={disabled ? undefined : radioKeys(STYLE_PRESET_IDS, value, rtl, onPick)}
        className="mt-2 flex flex-wrap gap-2"
      >
        {STYLE_PRESET_IDS.map((id) => {
          const on = id === value;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              data-id={id}
              tabIndex={id === tabStop ? 0 : -1}
              disabled={disabled}
              onClick={() => onPick(id)}
              className={`vm-chip min-h-11 cursor-pointer rounded-[var(--vm-radius-chip)] border px-4 text-sm font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS} ${
                on
                  ? "border-transparent bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]"
                  : "border-[var(--vm-border)] bg-[var(--vm-surface)] text-[var(--vm-text)] hover:border-[var(--vm-accent)]"
              }`}
            >
              {labels[id]}
            </button>
          );
        })}
      </div>
      <FieldErrorLine error={error} />
    </div>
  );
}
