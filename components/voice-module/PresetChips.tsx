"use client";

// The style PRESET chips (Chaleureux / Professionnel / Dynamique / Posé): a radio group of chips, one tab stop,
// arrows move and select (cf. components/bricks/controls.tsx ChipGroup). Hook-free: the group is named by
// aria-label; the ids come from the caller (`idBase`). Colours only through the module's CSS variables.
// Q3 (VP item 5a): each chip carries ONE line saying what it changes for the caller (`hints`): the chip's name stays
// its name (aria-labelledby → the name span), the line is its description (aria-describedby → the line span).
// Q3 (item 5c): the label row also holds the section's « Modifié » mark and the style's own « Réinitialiser »
// (`mark`, `reset`: drawn by StyleSection only when the draft differs from the saved value).
import type { ReactNode } from "react";

import type { FieldErrorInfo } from "./field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "./FieldErrorLine";
import { radioKeys } from "./radio-keys";
import { LABEL, FOCUS } from "./style-classes";
import { STYLE_PRESET_IDS, type StylePresetId } from "./types";

export function PresetChips({
  label,
  labels,
  hints,
  idBase = "vm-preset",
  value,
  rtl,
  disabled,
  badge,
  mark,
  reset,
  onPick,
  error,
}: {
  label: string;
  labels: Record<StylePresetId, string>;
  /** One line per chip: what it changes for the caller. */
  hints?: Record<StylePresetId, string>;
  /** A unique prefix for the chips' name / description ids. */
  idBase?: string;
  /** The section's « Modifié » mark; the style's « Réinitialiser » (both Q3). */
  mark?: ReactNode;
  reset?: ReactNode;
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
      <div className="flex min-h-5 items-center gap-2">
        <p className={LABEL}>{label}</p>
        {badge}
        {mark}
        {reset ? <span className="ms-auto inline-flex">{reset}</span> : null}
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        aria-invalid={ariaInvalid(error)}
        data-vm-invalid={ariaInvalid(error) ? "" : undefined}
        aria-describedby={describedBy(error?.domId)}
        onKeyDown={disabled ? undefined : radioKeys(STYLE_PRESET_IDS, value, rtl, onPick)}
        className={hints ? "mt-2 grid grid-cols-1 gap-2 @md:grid-cols-2" : "mt-2 flex flex-wrap gap-2"}
      >
        {STYLE_PRESET_IDS.map((id) => {
          const on = id === value;
          const nameId = `${idBase}-${id}-name`;
          const hintId = `${idBase}-${id}-hint`;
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
              {...(hints ? { "aria-labelledby": nameId, "aria-describedby": hintId } : {})}
              className={`vm-chip min-h-11 cursor-pointer rounded-[var(--vm-radius-chip)] border px-4 text-sm font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${hints ? "flex flex-col items-start justify-center gap-0.5 py-2 text-start" : ""} ${FOCUS} ${
                on
                  ? "border-transparent bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]"
                  : "border-[var(--vm-border)] bg-[var(--vm-surface)] text-[var(--vm-text)] hover:border-[var(--vm-accent)]"
              }`}
            >
              {hints ? (
                <>
                  <span id={nameId}>{labels[id]}</span>
                  <span id={hintId} data-vm-preset-hint={id} className={`text-xs font-normal ${on ? "text-[var(--vm-accent-ink)]" : "text-[var(--vm-muted)]"}`}>
                    {hints[id]}
                  </span>
                </>
              ) : (
                labels[id]
              )}
            </button>
          );
        })}
      </div>
      <FieldErrorLine error={error} />
    </div>
  );
}
