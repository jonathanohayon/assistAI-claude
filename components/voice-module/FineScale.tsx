"use client";

// A five-stop fine scale (warmth, emotion): a radio group (one tab stop, arrows move and select, mirrored in
// right-to-left), the plain words at its two ENDS only, the middle stop marked « par défaut »
// (cf. components/vox/StyleScale.tsx). Hook-free: role="radio" buttons, the group is named by aria-label.
import type { ReactNode } from "react";

import type { FieldErrorInfo } from "./field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "./FieldErrorLine";
import { radioKeys } from "./radio-keys";
import { LABEL, FOCUS, HINT } from "./style-classes";
import { SCALE_DEFAULT, SCALE_STOPS } from "./style-edits";

const IDS = SCALE_STOPS.map(String);

export function FineScale({
  scaleKey,
  label,
  tag,
  low,
  high,
  defaultWord,
  stopLabel,
  stopDefaultLabel,
  value,
  rtl,
  disabled,
  onPick,
  error,
  reset,
}: {
  scaleKey: string;
  /** Q3: this scale's own « Réinitialiser » (to the saved value), in its label row; absent = none. */
  reset?: ReactNode;
  label: string;
  /** A small label beside the name (the site's « en test »); absent → none. */
  tag?: string;
  low: string;
  high: string;
  defaultWord: string;
  stopLabel: (n: number, total: number) => string;
  stopDefaultLabel: string;
  /** The stop the draft shows (0..4); absent → the default (2). */
  value: number | undefined;
  rtl: boolean;
  disabled?: boolean;
  onPick: (stop: number) => void;
  /** A refused save names this scale (./field-errors.ts). */
  error?: FieldErrorInfo;
}) {
  const current = value ?? SCALE_DEFAULT;
  const pick = (id: string) => onPick(Number(id));
  return (
    <div data-vm-scale={scaleKey}>
      <div className="flex items-center justify-between gap-3">
        <p className={LABEL}>
          {label}
          {tag ? (
            <span data-vm-scale-tag className="ms-2 inline-flex rounded-full border border-[var(--vm-border)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--vm-muted)]">
              {tag}
            </span>
          ) : null}
        </p>
        {reset}
      </div>
      {/* Five 44 px stops and two words need 20.25rem on one line; under that, the words sit above the scale. */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 @[20.25rem]:flex-nowrap">
        <span className={HINT} aria-hidden>
          {low}
        </span>
        <div
          role="radiogroup"
          aria-label={label}
          aria-invalid={ariaInvalid(error)}
          data-vm-invalid={ariaInvalid(error) ? "" : undefined}
          aria-describedby={describedBy(error?.domId)}
          onKeyDown={disabled ? undefined : radioKeys(IDS, String(current), rtl, pick)}
          className="vm-scale relative order-last flex basis-full items-center justify-between @[20.25rem]:order-none @[20.25rem]:flex-1"
        >
          <span aria-hidden className="absolute inset-x-5 top-1/2 block h-px -translate-y-1/2 bg-[var(--vm-border)]" />
          {SCALE_STOPS.map((s) => {
            const on = s === current;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={on}
                data-id={String(s)}
                data-stop={s}
                tabIndex={on ? 0 : -1}
                disabled={disabled}
                aria-label={s === SCALE_DEFAULT ? stopDefaultLabel : stopLabel(s + 1, SCALE_STOPS.length)}
                onClick={() => onPick(s)}
                className={`relative grid h-11 w-11 cursor-pointer place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
              >
                <span
                  aria-hidden
                  className={`block rounded-full border-2 ${
                    on
                      ? "h-5 w-5 border-[var(--vm-accent)] bg-[var(--vm-accent)]"
                      : "h-3.5 w-3.5 border-[var(--vm-border)] bg-[var(--vm-surface)]"
                  }`}
                />
              </button>
            );
          })}
        </div>
        <span className={HINT} aria-hidden>
          {high}
        </span>
      </div>
      <p aria-hidden className={`mt-0.5 text-center ${HINT}`}>
        {defaultWord}
      </p>
      <FieldErrorLine error={error} />
    </div>
  );
}
