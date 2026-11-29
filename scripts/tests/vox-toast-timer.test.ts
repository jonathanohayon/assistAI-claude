// V0b: the vox toast lifetime (components/vox/dismiss-timer.ts + Toast.tsx).
//   - success leaves after 6 s; error and info never time out;
//   - hover or focus inside pauses the timer, which then RESUMES (time left,
//     not a fresh 6 s);
//   - Toast.tsx wires pointer/focus to the timer and the provider uses the policy;
//   - each property fails on a mutant (no pause, reset instead of resume,
//     error auto-dismisses).
// Fake clock, no DOM, mock data only. Run with:  npx tsx scripts/tests/vox-toast-timer.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { autoDismissMs, startDismissTimer, SUCCESS_TOAST_MS, type Clock, type DismissTimer } from "../../components/vox/dismiss-timer";
import type { ToastTone } from "../../components/vox/Toast";

const ROOT = path.resolve(__dirname, "..", "..");

/** A fake clock: timers fire only when the test advances time. */
function fakeClock() {
  let t = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => t,
    setTimeout: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  const advanceTo = (target: number) => {
    for (;;) {
      const next = [...timers.entries()].filter(([, x]) => x.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    t = target;
  };
  return { clock, advanceTo, pending: () => timers.size };
}

type Start = (ms: number, onExpire: () => void, clock: Clock) => DismissTimer;
type Policy = (tone: ToastTone) => number | null;

/** Mirrors what <Toast timeoutMs={policy(tone)}> does on mount. */
function mount(tone: ToastTone, start: Start, policy: Policy) {
  const c = fakeClock();
  const s = { gone: false };
  const ms = policy(tone);
  const timer = ms === null ? null : start(ms, () => (s.gone = true), c.clock);
  return { ...c, s, timer };
}

/** The required behaviour; returns the first broken property, or null. */
function check(start: Start, policy: Policy): string | null {
  // 1. success is gone at 6 s, not before.
  {
    const m = mount("success", start, policy);
    m.advanceTo(5999);
    if (m.s.gone) return "success gone before 6 s";
    m.advanceTo(6000);
    if (!m.s.gone) return "success not gone at 6 s";
  }
  // 2. hover at 3 s → still there at 10 s; leave → gone 3 s later, not before.
  for (const reason of ["hover", "focus"] as const) {
    const m = mount("success", start, policy);
    m.advanceTo(3000);
    m.timer?.pause(reason);
    m.advanceTo(10000);
    if (m.s.gone) return `${reason}: gone while paused`;
    m.timer?.resume(reason);
    m.advanceTo(12999);
    if (m.s.gone) return `${reason}: gone before the 3 s left`;
    m.advanceTo(13000);
    if (!m.s.gone) return `${reason}: not gone 3 s after resuming (reset instead of resume?)`;
  }
  // 3. hover and focus together: leaving with the pointer while focus is inside stays paused.
  {
    const m = mount("success", start, policy);
    m.advanceTo(1000);
    m.timer?.pause("hover");
    m.timer?.pause("focus");
    m.advanceTo(2000);
    m.timer?.resume("hover");
    m.advanceTo(30000);
    if (m.s.gone) return "gone while focus is still inside";
    m.timer?.resume("focus");
    m.advanceTo(34999);
    if (m.s.gone) return "both: gone before the 5 s left";
    m.advanceTo(35000);
    if (!m.s.gone) return "both: not gone 5 s after the last reason ended";
  }
  // 4. two pause/resume cycles add up (time left keeps shrinking).
  {
    const m = mount("success", start, policy);
    m.advanceTo(2000);
    m.timer?.pause("hover");
    m.advanceTo(4000);
    m.timer?.resume("hover");
    m.advanceTo(6000);
    m.timer?.pause("hover");
    m.advanceTo(9000);
    m.timer?.resume("hover");
    m.advanceTo(10999);
    if (m.s.gone) return "cycles: gone too early";
    m.advanceTo(11000);
    if (!m.s.gone) return "cycles: not gone after 6 s of un-paused time";
  }
  // 5. error and info stay: still there at 60 s, no timer at all.
  for (const tone of ["error", "info"] as const) {
    const m = mount(tone, start, policy);
    m.advanceTo(60000);
    if (m.s.gone) return `${tone} auto-dismissed`;
    if (m.pending() !== 0 || m.timer !== null) return `${tone} has a timer`;
  }
  // 6. cancel (unmount / closed by hand) never fires afterwards.
  {
    const m = mount("success", start, policy);
    m.advanceTo(1000);
    m.timer?.cancel();
    m.advanceTo(60000);
    if (m.s.gone) return "fired after cancel";
  }
  return null;
}

// ── The real implementation passes ──────────────────────────────────────────
assert.equal(SUCCESS_TOAST_MS, 6000);
assert.equal(autoDismissMs("success"), 6000);
assert.equal(autoDismissMs("error"), null, "error never times out");
assert.equal(autoDismissMs("info"), null, "info never times out");
assert.equal(check(startDismissTimer, autoDismissMs), null);
{
  const m = mount("success", startDismissTimer, autoDismissMs);
  m.advanceTo(2500);
  m.timer?.pause("hover");
  m.advanceTo(9000);
  assert.equal(m.timer?.remaining(), 3500, "remaining is frozen while paused");
}

// ── Mutation proofs: each broken variant is caught ──────────────────────────
// a. no pause: pause/resume do nothing.
const noPause: Start = (ms, fn, clock) => ({ ...startDismissTimer(ms, fn, clock), pause: () => {}, resume: () => {} });
assert.match(check(noPause, autoDismissMs) ?? "", /gone while paused/, "no-pause mutant caught");
// b. reset instead of resume: the timer starts over with the full delay.
const reset: Start = (ms, fn, clock) => {
  let inner = startDismissTimer(ms, fn, clock);
  const paused = new Set<string>();
  return {
    pause: (r) => {
      paused.add(r);
      inner.cancel();
    },
    resume: (r) => {
      paused.delete(r);
      if (paused.size === 0) {
        inner.cancel();
        inner = startDismissTimer(ms, fn, clock);
      }
    },
    cancel: () => inner.cancel(),
    remaining: () => inner.remaining(),
  };
};
assert.match(check(reset, autoDismissMs) ?? "", /not gone 3 s after resuming/, "reset mutant caught");
// c. error auto-dismisses (every tone gets the 6 s).
assert.match(check(startDismissTimer, () => SUCCESS_TOAST_MS) ?? "", /error auto-dismissed/, "error-timeout mutant caught");
// d. a single pause flag (hover leave un-pauses despite focus inside).
const oneFlag: Start = (ms, fn, clock) => {
  const inner = startDismissTimer(ms, fn, clock);
  return { ...inner, pause: () => inner.pause("hover"), resume: () => inner.resume("hover") };
};
assert.match(check(oneFlag, autoDismissMs) ?? "", /gone while focus is still inside/, "single-flag mutant caught");

// ── Wiring in Toast.tsx (no DOM here: the browser run proves the events) ───
const src = readFileSync(path.join(ROOT, "components/vox/Toast.tsx"), "utf8");
assert.match(src, /onMouseEnter=\{\(\) => timer\.current\?\.pause\("hover"\)\}/);
assert.match(src, /onMouseLeave=\{\(\) => timer\.current\?\.resume\("hover"\)\}/);
assert.match(src, /onFocus=\{\(\) => timer\.current\?\.pause\("focus"\)\}/);
assert.match(src, /onBlur=\{onBlur\}/);
assert.match(src, /if \(!e\.currentTarget\.contains\(e\.relatedTarget as Node \| null\)\) timer\.current\?\.resume\("focus"\)/, "focus moving inside keeps the pause");
assert.match(src, /timeoutMs=\{autoDismissMs\(it\.tone\)\}/, "the provider applies the policy");
assert.match(src, /timeoutMs = null,/, "a bare <Toast> never times out");
assert.match(src, /return \(\) => \{\s*tm\.cancel\(\);/, "unmount cancels the timer");
// No exit animation (reduced motion has nothing to reduce); the delay is not in copy.
assert.doesNotMatch(readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8"), /@keyframes|animation:|transition:/);
for (const l of ["fr", "en"]) {
  assert.doesNotMatch(readFileSync(path.join(ROOT, `messages/vox/${l}.json`), "utf8"), /\b6\s?s\b|6000/, `${l}: the toast delay is not in copy`);
}

console.log("vox-toast-timer: all assertions passed");
