// VoiceBars (J1): a static level meter (F4 .vb / .vb2 / .bars), decorative.
// Each bar's height is set in CSS; `data-vx-bars` is the hook J2 animates
// (under prefers-reduced-motion it stays this still picture).
// `driven` (direction C): the bars are played by their component while
// something is live (engine.ts voiceBarsLoop), never by the page's session;
// at rest they are the CSS's low, still bars.
import type { Ref } from "react";

export function VoiceBars({ n, className, driven = false, ref }: { n: number; className: string; driven?: boolean; ref?: Ref<HTMLSpanElement> }) {
  return (
    <span ref={ref} className={`vx-bars ${className}`} data-vx-bars={driven ? "driven" : ""} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}
