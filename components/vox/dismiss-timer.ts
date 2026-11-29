// Auto-dismiss policy and timer of the vox toasts, pure (no React, no DOM)
// so the tests drive it with a fake clock.
//
// Policy: only a SUCCESS toast leaves by itself, after SUCCESS_TOAST_MS. An
// error never times out (the reader must see it), and neither does info.
// The delay is a UI constant, not a latency claim: it lives in code, never in
// copy, so the "contract durations only" check on messages does not see it.
//
// Timer: paused while ANY reason holds (the pointer is over the toast, or
// focus is inside it); when the last reason ends it resumes with the time that
// was left, it does not start over.
import type { ToastTone } from "./Toast";

export const SUCCESS_TOAST_MS = 6000;

/** How long a toast of this tone stays by itself; null = until dismissed. */
export function autoDismissMs(tone: ToastTone): number | null {
  return tone === "success" ? SUCCESS_TOAST_MS : null;
}

export type PauseReason = "hover" | "focus";

export type Clock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type DismissTimer = {
  pause: (reason: PauseReason) => void;
  resume: (reason: PauseReason) => void;
  cancel: () => void;
  /** Time left, in ms (for tests and debugging). */
  remaining: () => number;
};

/** Starts at once; calls onExpire once, after `ms` of un-paused time. */
export function startDismissTimer(ms: number, onExpire: () => void, clock: Clock = realClock): DismissTimer {
  let remaining = ms;
  let startedAt = 0;
  let handle: unknown = null;
  let done = false;
  const reasons = new Set<PauseReason>();

  const run = () => {
    if (done || handle !== null || reasons.size > 0) return;
    startedAt = clock.now();
    handle = clock.setTimeout(() => {
      handle = null;
      done = true;
      onExpire();
    }, remaining);
  };
  const stop = () => {
    if (handle === null) return;
    clock.clearTimeout(handle);
    handle = null;
    remaining = Math.max(0, remaining - (clock.now() - startedAt));
  };

  run();
  return {
    pause(reason) {
      reasons.add(reason);
      stop();
    },
    resume(reason) {
      reasons.delete(reason);
      run();
    },
    cancel() {
      stop();
      done = true;
    },
    remaining: () => (handle === null ? remaining : Math.max(0, remaining - (clock.now() - startedAt))),
  };
}
