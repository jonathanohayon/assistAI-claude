"use client";

// « Ton » (« Plus de réglages », first): one card per tone the site offers, its name and one line. A radio group:
// one tab stop, arrows move and select (./radio-keys). Hook-free. Colours only through the module's CSS variables.
//   - no listening button: the tone is heard in the live test, which the line under the cards leads to (given only
//     when the test card is on screen; on a phone that card is further down the page);
//   - "custom" (an agent with an older warmth / expressiveness setting): no card is selected and a line says so. It
//     keeps its sound until a tone is chosen.
import type { ReactNode } from "react";

import type { FieldErrorInfo } from "./field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "./FieldErrorLine";
import { radioKeys } from "./radio-keys";
import { FOCUS, HINT, LABEL } from "./style-classes";
import type { ToneMessages } from "./tone-messages";
import type { ToneId, ToneValue } from "./types";

export function ToneCards({
  m,
  testTitle,
  offered,
  value,
  idBase,
  rtl,
  disabled,
  reset,
  error,
  onPick,
}: {
  m: ToneMessages;
  /** The live test's own title; absent = it is not on screen, and nothing sends there. */
  testTitle?: string;
  offered: readonly ToneId[];
  value: ToneValue;
  idBase: string;
  rtl: boolean;
  disabled?: boolean;
  reset?: ReactNode;
  error?: FieldErrorInfo;
  onPick: (tone: ToneId) => void;
}) {
  const selected = value !== "custom" && offered.includes(value) ? value : null;
  const tabStop = selected ?? offered[0];
  const customId = `${idBase}-custom`;
  return (
    <div data-vm-tone={value}>
      <div className="flex min-h-5 items-center gap-2">
        <p className={LABEL}>{m.label}</p>
        {reset ? <span className="ms-auto inline-flex">{reset}</span> : null}
      </div>
      <p className={`m-0 mt-0.5 ${HINT}`}>{m.hint}</p>
      {value === "custom" ? (
        <p id={customId} role="note" data-vm-tone-custom className="m-0 mt-2 text-sm text-[var(--vm-text)]">
          {m.customNote}
        </p>
      ) : null}
      <div
        role="radiogroup"
        aria-label={m.label}
        aria-invalid={ariaInvalid(error)}
        data-vm-invalid={ariaInvalid(error) ? "" : undefined}
        aria-describedby={describedBy(value === "custom" ? customId : null, error?.domId)}
        onKeyDown={disabled ? undefined : radioKeys(offered, selected, rtl, onPick)}
        className="mt-3 grid grid-cols-1 gap-2 @md:grid-cols-2"
      >
        {offered.map((id) => {
          const on = id === selected;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-labelledby={`${idBase}-${id}-name`}
              aria-describedby={`${idBase}-${id}-hint`}
              data-id={id}
              tabIndex={id === tabStop ? 0 : -1}
              disabled={disabled}
              onClick={() => onPick(id)}
              className={`vm-tone flex min-h-14 cursor-pointer flex-col items-start justify-center gap-0.5 rounded-[var(--vm-radius-card)] border border-[var(--vm-border)] bg-[var(--vm-surface)] px-4 py-2 text-start text-[var(--vm-text)] transition-shadow duration-150 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS} ${
                on ? "ring-2 ring-[var(--vm-selected)] ring-offset-2 ring-offset-[var(--vm-selected-offset)]" : "hover:shadow-sm"
              }`}
            >
              <span id={`${idBase}-${id}-name`} className="text-sm font-semibold">
                {m.names[id]}
              </span>
              <span id={`${idBase}-${id}-hint`} className={HINT}>
                {m.lines[id]}
              </span>
            </button>
          );
        })}
      </div>
      <FieldErrorLine error={error} />
      {testTitle ? (
        <p className={`m-0 mt-3 ${HINT}`} data-vm-tone-hear>
          {m.hearBefore}
          <button
            type="button"
            onClick={(e) => {
              // To the live test of the same module, and onto its button.
              const column = e.currentTarget.closest("[data-voice-module]")?.querySelector<HTMLElement>("[data-voice-test-column]");
              const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              column?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
              column?.querySelector<HTMLElement>("[data-vm-test-button]")?.focus({ preventScroll: true });
            }}
            className={`cursor-pointer rounded-sm font-semibold text-[var(--vm-text)] underline underline-offset-2 ${FOCUS}`}
          >
            {testTitle}
          </button>
          .
        </p>
      ) : null}
    </div>
  );
}
