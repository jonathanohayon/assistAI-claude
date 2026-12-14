// The InfoTip note's OPEN motion (pure: the unit test drives it). Opacity +
// a small rise, through the vox motion's one door (motion/plan.ts vxAnimate:
// transform / opacity only). Duration, easing and distance are tokens:
// --vx-motion-pop (the note's own short duration), --vx-motion-ease,
// --vx-motion-rise. NONE under prefers-reduced-motion (read live by the
// caller, lib/reduced-motion-query.ts), and none when a token is missing.
// Closing is instant (the note is hidden).
// A FLIPPED-UP note (info-tip-place.ts side "above", VP 14/12): the same fade,
// and a translate TOWARD its resting place, from below: --vx-space-3 (12 px,
// inside VP's 8–18 px; the below note's --vx-motion-rise is 0.5em of the
// note's 15 px text = 7.5 px, under that range; a spacing token, not a new
// motion one: the engine's MOTION_TOKENS registry stays as it is).
import type { InfoTipSide } from "./info-tip-place";
import { parseMs, riseFrames, type Frame } from "./motion/plan";

export const INFO_TIP_MOTION_TOKENS = { duration: "--vx-motion-pop", ease: "--vx-motion-ease", rise: "--vx-motion-rise", flipRise: "--vx-space-3" } as const;

export type InfoTipMotion = { frames: Frame[]; options: KeyframeAnimationOptions };

/** The open animation, or null (reduced motion, or a missing / zero token). */
export function infoTipOpenMotion(reduced: boolean, get: (name: string) => string, side: InfoTipSide = "below"): InfoTipMotion | null {
  if (reduced) return null;
  const duration = parseMs(get(INFO_TIP_MOTION_TOKENS.duration) ?? "");
  const easing = (get(INFO_TIP_MOTION_TOKENS.ease) ?? "").trim();
  const rise = (get(side === "above" ? INFO_TIP_MOTION_TOKENS.flipRise : INFO_TIP_MOTION_TOKENS.rise) ?? "").trim();
  if (duration === null || !(duration > 0) || !easing || !rise) return null;
  return { frames: riseFrames(rise), options: { duration, easing } };
}
