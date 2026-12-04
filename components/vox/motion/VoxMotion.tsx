"use client";
// VoxMotion (J2): the ONE client island of the vox motion layer. It renders
// NOTHING on the server (so the server HTML is the page's final frame, with or
// without it), then starts the engine (./engine.ts) on the data-vx-* hooks the
// server components rendered. The scroll progress rule is client-only: it
// appears after hydration and only when motion is allowed (position: fixed,
// so no layout shift). Reduced motion, live: the engine cancels; the rule goes.
import { useEffect, useSyncExternalStore } from "react";

import { REDUCED_MOTION, startVoxMotion } from "./engine";

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(REDUCED_MOTION);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
const motionAllowed = () => !window.matchMedia(REDUCED_MOTION).matches;
const onServer = () => false;

export function VoxMotion() {
  const motion = useSyncExternalStore(subscribe, motionAllowed, onServer);
  // Restarted when the rule appears / goes, so the engine sees it.
  useEffect(() => (motion ? startVoxMotion(window) : undefined), [motion]);
  return motion ? (
    <div className="vx-progress" aria-hidden="true">
      <i data-vx-progress="" />
    </div>
  ) : null;
}
