// The save check of the browser suite 92-switches, without a browser
// (scripts/tests/browser/switch-save-diff.ts): its sensor sees a presence
// (a flipped boolean, a different write, no write) before it passes anything.
// No DB. Run with:  npx tsx scripts/tests/switch-save-diff.test.ts
import assert from "node:assert/strict";

import { leaves, saveDiff, saveProblem, type Write } from "./browser/switch-save-diff";

const put = (body: unknown): Write => ({ method: "PUT", path: "/api/dashboard/config", body });

assert.deepEqual([...leaves({ a: { b: true, c: [1, "x"] }, d: null })], [["a.b", true], ["a.c.0", 1], ["a.c.1", "x"], ["d", null]], "leaves: nested paths, arrays by index");

// Presence: a flipped boolean is seen.
const on = [put({ voice: { bargeIn: true, patience: 3 } })];
const off = [put({ voice: { bargeIn: false, patience: 3 } })];
assert.deepEqual(saveDiff(on, off), { flipped: ["PUT /api/dashboard/config voice.bargeIn: true → false"], other: [], sameWrites: true });
assert.equal(saveProblem(on, off), null, "same write, a boolean flipped → right");

// Each wrong case → a problem.
assert.match(saveProblem([], [])!, /no write request/, "no write → red");
assert.match(saveProblem(on, [{ ...off[0], path: "/api/other" }])!, /different writes/, "another write → red");
assert.match(saveProblem(on, [...off, put({})])!, /different writes/, "an extra write → red");
assert.match(saveProblem(on, on)!, /no boolean.*identical bodies/, "identical bodies → red");
assert.match(saveProblem([put({ n: 1 })], [put({ n: 2 })])!, /no boolean.*n: 1 → 2/, "only a non-boolean change → red, named");
// Other differences are listed beside a flip, not hidden.
assert.deepEqual(saveDiff([put({ a: true, at: "1" })], [put({ a: false, at: "2" })]).other, ['PUT /api/dashboard/config at: "1" → "2"']);
console.log("ok: switch-save-diff: a flipped boolean on the same writes → right; no write / another or extra write / identical / non-boolean only → red; other differences listed");
