// The user's reduced-motion preference, read from the platform and FOLLOWED
// live. Import-free (no React, no motion) so a unit test can drive it with a
// fake matchMedia.
//
// Why not motion's useReducedMotion(): it reads the preference once, into
// useState, and never re-renders when it changes (its own TODO says so), so
// a script-driven loop started before the user turned "reduce motion" on
// kept running.

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

type MediaQueryLike = Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;
export type MatchMedia = (query: string) => MediaQueryLike;

const platformMatchMedia = (): MatchMedia | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? (q) => window.matchMedia(q) : null;

/** Subscribes to changes of the preference; returns the unsubscribe. */
export function subscribeReducedMotion(onChange: () => void, mm: MatchMedia | null = platformMatchMedia()): () => void {
  if (!mm) return () => {};
  const mq = mm(REDUCED_MOTION_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** The preference now: true = the user asked for reduced motion. No matchMedia → false. */
export function readReducedMotion(mm: MatchMedia | null = platformMatchMedia()): boolean {
  return mm ? mm(REDUCED_MOTION_QUERY).matches : false;
}
