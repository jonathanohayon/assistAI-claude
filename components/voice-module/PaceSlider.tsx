"use client";

// « Rythme de parole »: five notches, Very slow … Very fast, Normal marked in the centre; the value in words, never
// a number (cf. components/bricks/voice/VoiceBrick.tsx PaceSlider). Native range input: in right-to-left it runs
// from the right and the arrow keys follow what the eye sees. The fill goes from the centre mark to the thumb with
// LOGICAL offsets (inset-inline-start), so it mirrors with the direction. Hook-free: the input sits inside its label.
// An exact speed (« Vitesse exacte ») sits on its nearest notch and reads « Custom » until the slider or Reset is
// touched; touching the slider commits the notch under the thumb even when it doesn't move (VoiceBrick's `touch`),
// ONE edit per gesture (the gesture's own change event, else its pointer-up / key-up). Q1: a key-up is a touch only
// for a key that changes the value (arrows, Home / End / PageUp / PageDown), never Tab / Shift / a modifier.
// Q3 (VP item 5b, verified): five LABELLED stops (the notches; Très lent / Normal / Très rapide written under the
// track), the native range's own keys (arrows one stop, Home / End the ends, PageUp / PageDown), and the value
// ANNOUNCED as the stop's word (aria-valuetext = « Lent », « Personnalisé »…, never the number).
import type { KeyboardEvent, SyntheticEvent } from "react";

import type { FieldErrorInfo } from "./field-errors";
import { ariaInvalid, describedBy, FieldErrorLine } from "./FieldErrorLine";
import { HINT, LABEL, FOCUS } from "./style-classes";
import { PACE_NOTCHES, PACE_NORMAL, paceFill, paceIndex, paceResettable, paceTouch, paceTouchKey } from "./style-edits";
import { PACE_WORD_KEYS, type PaceWordKey } from "./style-messages";

const THUMB = [
  "[&::-webkit-slider-runnable-track]:bg-transparent [&::-moz-range-track]:bg-transparent",
  "[&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[var(--vm-surface)] [&::-webkit-slider-thumb]:bg-[var(--vm-accent)] [&::-webkit-slider-thumb]:shadow",
  "[&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[var(--vm-surface)] [&::-moz-range-thumb]:bg-[var(--vm-accent)] [&::-moz-range-thumb]:shadow",
].join(" ");

export function PaceSlider({
  label,
  words,
  resetLabel,
  value,
  custom = false,
  disabled,
  onPace,
  onReset,
  error,
  note,
  noteLive = false,
}: {
  label: string;
  words: Record<PaceWordKey, string>;
  resetLabel: string;
  /** 0..4 or null (not set → shows Normal). */
  value: number | null;
  /** An exact speed is set: the slider reads « Custom » and its first touch clears it. */
  custom?: boolean;
  disabled?: boolean;
  onPace: (notch: number) => void;
  onReset: () => void;
  /** A refused save names the pace (./field-errors.ts). */
  error?: FieldErrorInfo;
  /** One sentence under the notches (the voice takes the pace as an instruction). */
  note?: { id: string; text: string };
  /** Hold a polite live region for the note, mounted before it: read out when an engine choice brings it up. */
  noteLive?: boolean;
}) {
  const index = paceIndex(value);
  const current = custom ? words.custom : words[PACE_WORD_KEYS[index] ?? "normal"];
  // The gesture already emitted through its change event (a mark on the input itself: no hook).
  const MOVED = "vmPaceMoved";
  const touch = (e: SyntheticEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const moved = el.dataset[MOVED] === "1";
    delete el.dataset[MOVED];
    const notch = paceTouch(custom, moved, Number(el.value));
    if (notch !== null) onPace(notch);
  };
  // Q1: Tab / Shift / a modifier key-up is no touch (and leaves the gesture's « moved » mark to its own key-up).
  const keyTouch = (e: KeyboardEvent<HTMLInputElement>) => {
    if (paceTouchKey(e.key)) touch(e);
  };
  const noteLine = note ? (
    <p id={note.id} data-vm-pace-note className={`m-0 mt-2 ${HINT}`}>
      {note.text}
    </p>
  ) : null;
  return (
    <div data-vm-pace data-vm-pace-custom={custom ? "" : undefined}>
      <div className="flex items-baseline justify-between gap-3">
        {/* The visible label; the range's accessible name is the sr-only one inside its <label>. */}
        <span className={LABEL} aria-hidden>
          {label}
        </span>
        <div className="flex items-baseline gap-3">
          <span className="text-sm font-semibold text-[var(--vm-text)]" aria-hidden>
            {current}
          </span>
          {paceResettable(value, custom) && (
            <button
              type="button"
              data-vm-pace-reset
              disabled={disabled}
              onClick={onReset}
              className={`min-h-11 cursor-pointer rounded-lg px-1 text-sm font-semibold text-[var(--vm-accent)] underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
            >
              {resetLabel}
            </button>
          )}
        </div>
      </div>
      <label className="vm-slider relative mt-1 block h-11">
        <span className="sr-only">{label}</span>
        <span aria-hidden className="absolute inset-x-2.5 top-1/2 block h-1.5 -translate-y-1/2 rounded-full bg-[var(--vm-border)]">
          <span data-vm-pace-fill className="absolute inset-y-0 block rounded-full bg-[var(--vm-accent)]" style={paceFill(index)} />
        </span>
        <input
          type="range"
          min={0}
          max={PACE_NOTCHES - 1}
          step={1}
          value={index}
          disabled={disabled}
          aria-valuetext={current}
          aria-invalid={ariaInvalid(error)}
          data-vm-invalid={ariaInvalid(error) ? "" : undefined}
          aria-describedby={describedBy(note?.id, error?.domId)}
          onChange={(e) => {
            e.currentTarget.dataset[MOVED] = "1";
            onPace(Number(e.currentTarget.value));
          }}
          onPointerUp={touch}
          onKeyUp={keyTouch}
          className={`relative h-11 w-full cursor-pointer appearance-none bg-transparent disabled:cursor-not-allowed disabled:opacity-60 ${THUMB} ${FOCUS}`}
        />
      </label>
      {/* Notches under the track, aligned with the thumb stops; Normal's is taller and darker. */}
      <div aria-hidden className="flex justify-between px-2.5">
        {PACE_WORD_KEYS.map((p, i) => (
          <span key={p} className={i === PACE_NORMAL ? "h-3 w-0.5 rounded bg-[var(--vm-text)]" : "h-2 w-px bg-[var(--vm-muted)]"} />
        ))}
      </div>
      <div aria-hidden className={`mt-1 grid grid-cols-3 ${HINT}`}>
        <span className="text-start">{words.very_slow}</span>
        <span className="text-center">{words.normal}</span>
        <span className="text-end">{words.very_fast}</span>
      </div>
      {noteLive ? <div role="status">{noteLine}</div> : noteLine}
      <FieldErrorLine error={error} />
    </div>
  );
}
