"use client";
// VoxHover (direction C, 13/12): the hover lifts of the kit (buttons, choice
// rows, cards that are links) on every vox page. It renders NOTHING (the
// server HTML is unchanged) and starts the motion engine's lifts
// (./motion/engine.ts startVoxHover), which own the reduced-motion rule: with
// reduce, no listener and no animation; a live change cancels them.
import { useEffect } from "react";

import { startVoxHover } from "./motion/engine";

export function VoxHover() {
  useEffect(() => startVoxHover(window), []);
  return null;
}
