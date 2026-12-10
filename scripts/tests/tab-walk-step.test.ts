// The Tab walk's stop rule of 92-switches (scripts/tests/browser/tab-walk-step.ts),
// without a browser. Presence control first: run 1's rule, on the centre
// drawer's real focus sequence (each day: switch, two time inputs of 2-3
// sub-fields each, the copy button), stops after the FIRST day's switch.
// No DB. Run with:  npx tsx scripts/tests/tab-walk-step.test.ts
import assert, { assertCount } from "./lib/counting-assert";

import { newWalk, oldWalkStep, walkStep } from "./browser/tab-walk-step";

/** The drawer's Tab sequence: per day, the switch, open time (3 presses), close time (3 presses), copy; then back to the first field (wrap). */
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const sequence = ["name", "address", ...DAYS.flatMap((d) => [`sw-${d}`, `open-${d}`, `open-${d}`, `open-${d}`, `close-${d}`, `close-${d}`, `close-${d}`, `copy-${d}`]), "delete", "done", "name"];

/** The switches a rule yields before it stops. */
function walk(step: (s: ReturnType<typeof newWalk>, id: string | null) => string): string[] {
  const s = newWalk();
  const out: string[] = [];
  for (const id of sequence) {
    const r = step(s, id);
    if (r === "stop") break;
    if (r === "new" && id.startsWith("sw-")) out.push(id);
  }
  return out;
}

// Presence: the old rule reproduces run 1 (1 of 7).
assert.deepEqual(walk(oldWalkStep), ["sw-sun"], "presence: run 1's rule stops inside the first day's time input (1 of 7)");
// The new rule reaches every day.
assert.deepEqual(walk(walkStep), DAYS.map((d) => `sw-${d}`), "the new rule reaches the 7 day switches");

// Each outcome.
const s = newWalk();
assert.equal(walkStep(s, "a"), "new");
assert.equal(walkStep(s, "a"), "repeat", "the same element again (a sub-field) → repeat, not stop");
assert.equal(walkStep(s, "b"), "new");
assert.equal(walkStep(s, "a"), "stop", "an earlier element, not the previous → the focus wrapped → stop");
assert.equal(walkStep(newWalk(), null), "stop", "no focused element → stop");

console.log(`tab-walk-step: ${assertCount()} checks passed (run 1's rule stops at 1 of 7 day switches; the new rule reaches 7; repeat / wrap / none)`);
