"use client";
// DrawnCheck (direction C, 13/12): the success check glyph (ultramarine via
// currentColor, never green). Its one stroke (pathLength 1) is drawn in full
// by the CSS; when `armed` (a ref the parent sets once its own first paint is
// done) is on as the check MOUNTS, the motion engine's drawCheck runs its
// stroke-dashoffset from 1 to 0, so a check that appears after a step draws
// itself, and one already in the server HTML stays still. Reduced motion →
// nothing moves (drawCheck returns null).
import { useEffect, useRef, type RefObject } from "react";

import { drawCheck } from "./motion/engine";

export function DrawnCheck({ armed }: { armed?: RefObject<boolean> }) {
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    if (!armed?.current || !path.current) return;
    return drawCheck(window, path.current) ?? undefined;
  }, [armed]);
  return (
    <svg className="vx-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path ref={path} d="M3 8.5 6.5 12 13 4.5" pathLength={1} data-vx-check="" />
    </svg>
  );
}
