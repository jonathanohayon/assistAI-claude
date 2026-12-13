// The InfoTip note's OPEN motion (pure: the unit test drives it). Opacity +
// a small rise, through the vox motion's one door (motion/plan.ts vxAnimate:
// transform / opacity only). Duration, easing and distance are tokens:
// --vx-motion-pop (the note's own short duration), --vx-motion-ease,
// --vx-motion-rise. NONE under prefers-reduced-motion (read live by the
// caller, lib/reduced-motion-query.ts), and none when a token is missing.
// Closing is instant (the note is hidden).
import { parseMs, riseFrames, type Frame } from "./motion/plan";

export const INFO_TIP_MOTION_TOKENS = { duration: "--vx-motion-pop", ease: "--vx-motion-ease", rise: "--vx-motion-rise" } as const;

export type InfoTipMotion = { frames: Frame[]; options: KeyframeAnimationOptions };

/** The open animation, or null (reduced motion, or a missing / zero token). */
export function infoTipOpenMotion(reduced: boolean, get: (name: string) => string): InfoTipMotion | null {
  if (reduced) return null;
  const duration = parseMs(get(INFO_TIP_MOTION_TOKENS.duration) ?? "");
  const easing = (get(INFO_TIP_MOTION_TOKENS.ease) ?? "").trim();
  const rise = (get(INFO_TIP_MOTION_TOKENS.rise) ?? "").trim();
  if (duration === null || !(duration > 0) || !easing || !rise) return null;
  return { frames: riseFrames(rise), options: { duration, easing } };
}
