// The ONE switch's look, as data (import-free, unit-tested in
// scripts/tests/switch-component.test.ts). Rendered by components/bricks/Switch.tsx,
// the only place a role="switch" may be written (guarded by
// scripts/tests/switch-one-component.test.ts).
//
// The button IS the track: its focus sign is the one definition
// (`focus-visible:focus-ring`, app/globals.css) drawn around the visible
// track, and the touch target is a transparent ::before, 44 px tall and as
// wide as the track (44 / 48 px), so the layout box stays the track's.
// The knob sits at the inline START when off and slides to the inline END
// when on: in RTL (he) it mirrors (`rtl:-translate-x-5`), never leaving the track.

export type SwitchSize = "md" | "lg";
export type SwitchTone = "brand" | "teal" | "green";

/** Geometry in px: the knob travel (trackW - knob - 2 * pad) is the translate-x-5 (20 px) of both sizes. */
export const SWITCH_GEOMETRY: Record<SwitchSize, { trackW: number; trackH: number; knob: number; pad: number; hitH: number }> = {
  md: { trackW: 44, trackH: 24, knob: 20, pad: 2, hitH: 44 },
  lg: { trackW: 48, trackH: 28, knob: 24, pad: 2, hitH: 44 },
};

const SIZE: Record<SwitchSize, { track: string; knob: string }> = {
  md: { track: "h-6 w-11", knob: "h-5 w-5" },
  lg: { track: "h-7 w-12", knob: "h-6 w-6" },
};

/** The track's colour when on. */
export const SWITCH_TONE_ON: Record<SwitchTone, string> = {
  brand: "bg-gradient-to-r from-[#be185d] to-[#db2777]",
  teal: "bg-gradient-to-r from-[#22d3ee] to-[#0e7490] shadow-[0_0_16px_-2px_rgba(34,211,238,0.6)]",
  green: "bg-gradient-to-r from-[#10b981] to-[#059669] shadow-[0_0_12px_-2px_rgba(16,185,129,0.5)]",
};
/** The track when off: slate-400 (2.56:1 on white), darker on hover. */
export const SWITCH_OFF = "bg-[#94a3b8] hover:bg-[#64748b]";

/** The knob's travel: start when off, end when on (mirrored in RTL). */
export const KNOB_ON = "translate-x-5 rtl:-translate-x-5";
export const KNOB_OFF = "translate-x-0";

/** The 44 px touch target: a transparent ::before centred on the track, as wide as it (>= 44 px). */
export const SWITCH_HIT_AREA = "before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2";

export function switchClasses(o: { checked: boolean; size: SwitchSize; tone: SwitchTone; busy?: boolean }): { track: string; knob: string } {
  const size = SIZE[o.size];
  const track = [
    "relative inline-flex shrink-0 items-center rounded-full p-0.5",
    size.track,
    SWITCH_HIT_AREA,
    "transition-colors duration-200 motion-reduce:transition-none",
    "focus-visible:focus-ring",
    o.busy ? "cursor-wait" : "cursor-pointer disabled:cursor-not-allowed",
    "disabled:opacity-50",
    o.checked ? SWITCH_TONE_ON[o.tone] : SWITCH_OFF,
  ].join(" ");
  const knob = [
    "pointer-events-none block rounded-full bg-white shadow-md",
    size.knob,
    "transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
    o.checked ? KNOB_ON : KNOB_OFF,
  ].join(" ");
  return { track, knob };
}
