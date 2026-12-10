"use client";

import { useSyncExternalStore } from "react";

import { readReducedMotion, subscribeReducedMotion } from "./reduced-motion-query";

const subscribe = (onChange: () => void) => subscribeReducedMotion(onChange);
const clientSnapshot = () => readReducedMotion();
const serverSnapshot = () => false;

/**
 * The user's reduced-motion preference, safe for server-rendered markup:
 * false on the server and during hydration (the server snapshot), so the
 * first client render matches the server HTML (deriving it from a value that
 * is null during SSR threw a hydration error for anyone with "reduce motion"
 * on), then the real preference.
 *
 * It FOLLOWS changes: matchMedia('(prefers-reduced-motion: reduce)') is
 * subscribed, so turning "reduce motion" on mid-visit re-renders the callers
 * and their loops stop (motion's own useReducedMotion reads it once only).
 */
export function useReducedMotionAfterMount(): boolean {
  return useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
}
