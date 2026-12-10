"use client";

/**
 * THE switch of the dashboard: every on / off toggle renders this, and it is
 * the only file (with the vox site's own kit, components/vox/Switch.tsx)
 * allowed to write role="switch" (scripts/tests/switch-one-component.test.ts).
 *
 * - A native <button type="button" role="switch" aria-checked>: Space and
 *   Enter toggle it with no key handler of ours (and never submit a form).
 * - Named by `aria-label` OR `aria-labelledby` (exactly one, by type).
 * - Its focus sign is the ONE definition, `focus-visible:focus-ring`, on the
 *   button, which IS the visible track (no group / child indirection: the
 *   focused element is the one that draws the sign). The 44 px touch target
 *   is a transparent ::before, so the layout box is the track's.
 * - The knob mirrors in RTL. Look and geometry: ./switch-ui.ts.
 */

import { switchClasses, type SwitchSize, type SwitchTone } from "./switch-ui";

type SwitchName = { "aria-label": string; "aria-labelledby"?: never } | { "aria-labelledby": string; "aria-label"?: never };

export type SwitchProps = SwitchName & {
  checked: boolean;
  /** Called with the next state on a click, Space or Enter. */
  onCheckedChange: (next: boolean) => void;
  "aria-describedby"?: string;
  disabled?: boolean;
  /** A save in flight: aria-busy + a wait cursor (pair it with `disabled`). */
  busy?: boolean;
  /** md: 24 × 44 px track; lg: 28 × 48 px. Both keep a 44 px tall touch target. */
  size?: SwitchSize;
  /** The track's colour when on. */
  tone?: SwitchTone;
  /** Layout only (margins, alignment): never a focus or colour class. */
  className?: string;
  id?: string;
};

export function Switch(p: SwitchProps) {
  const { track, knob } = switchClasses({ checked: p.checked, size: p.size ?? "md", tone: p.tone ?? "brand", busy: p.busy });
  // Attribute order kept as the hand-built switches had it (type, role,
  // aria-checked, aria-label, …, class): unit suites match the markup.
  return (
    <button
      type="button"
      role="switch"
      aria-checked={p.checked}
      aria-label={p["aria-label"]}
      aria-labelledby={p["aria-labelledby"]}
      aria-describedby={p["aria-describedby"]}
      aria-busy={p.busy || undefined}
      disabled={p.disabled}
      className={p.className ? `${track} ${p.className}` : track}
      id={p.id}
      data-switch-track=""
      onClick={() => p.onCheckedChange(!p.checked)}
    >
      <span aria-hidden data-switch-knob="" className={knob} />
    </button>
  );
}
