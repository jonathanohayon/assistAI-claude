"use client";

// The voice module's switch: the module is standalone (scripts/tests/voice-module-boundary.test.ts: no import from
// components/bricks/), so it cannot render THE app switch, components/bricks/Switch.tsx. This file COPIES its
// behaviour and accessible name, and is the one other file allowed to write role="switch"
// (scripts/tests/switch-one-component.test.ts):
// - a native <button type="button" role="switch" aria-checked>: Space and Enter toggle it with no key handler of
//   ours (and never submit a form);
// - named by `aria-label` OR `aria-labelledby` (exactly one, by type), described by `aria-describedby`;
// - its focus sign is the ONE definition, `focus-visible:focus-ring`, on the button, which IS the visible track; the
//   44 px touch target is a transparent ::before, so the layout box is the track's (bricks/switch-ui.ts geometry, md);
// - the knob sits at the inline start when off, the inline end when on, mirrored in right-to-left.
// Colours: bare --vm-* tokens only (the track: --vm-accent on, --vm-muted off; the knob: --vm-surface).
// Hook-free: a unit can call it and press its onClick.

type SwitchName = { "aria-label": string; "aria-labelledby"?: never } | { "aria-labelledby": string; "aria-label"?: never };

export type VmSwitchProps = SwitchName & {
  checked: boolean;
  /** Called with the next state on a click, Space or Enter. */
  onCheckedChange: (next: boolean) => void;
  "aria-describedby"?: string;
  /** A refused save names this setting (../field-errors.ts). */
  "aria-invalid"?: true;
  disabled?: boolean;
  id?: string;
};

const TRACK = [
  "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5",
  "before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2",
  "transition-colors duration-200 motion-reduce:transition-none",
  "focus-visible:focus-ring",
  "cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
].join(" ");
const KNOB = "pointer-events-none block h-5 w-5 rounded-full bg-[var(--vm-surface)] transition-transform duration-200 motion-reduce:transition-none";

export function Switch(p: VmSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={p.checked}
      aria-label={p["aria-label"]}
      aria-labelledby={p["aria-labelledby"]}
      aria-describedby={p["aria-describedby"]}
      aria-invalid={p["aria-invalid"]}
      data-vm-invalid={p["aria-invalid"] ? "" : undefined}
      disabled={p.disabled}
      className={`${TRACK} ${p.checked ? "bg-[var(--vm-accent)]" : "bg-[var(--vm-muted)]"}`}
      id={p.id}
      data-vm-switch=""
      onClick={() => p.onCheckedChange(!p.checked)}
    >
      <span aria-hidden data-vm-switch-knob="" className={`${KNOB} ${p.checked ? "translate-x-5 rtl:-translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}
