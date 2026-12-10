// Guards suite 90's (c) verdict (scripts/tests/browser/landing-equal.ts): one
// load per CSS variant, the landings EQUAL across the variants.
//   1. presence: a planted different landing (one variant 200 px off), a
//      missing read and a NaN read are each RED, naming the tile;
//   2. equal landings (and within the 1 px tolerance) are green;
//   3. fewer than 2 variants or no tile is RED (never a vacuous pass).
import assert from "node:assert/strict";

import { LANDING_TOLERANCE_PX, landingProblems, type VariantLandings } from "./browser/landing-equal";

const TILES = ["voice", "persona"];
const v = (name: string, entries: [string, number | null][]): VariantLandings => ({ name, landings: new Map(entries) });
const equal = [
  v("with (step 1)", [["voice", 9], ["persona", 9]]),
  v("without the scroll padding", [["voice", 9], ["persona", 9]]),
  v("step 1's CSS removed (main)", [["voice", 9], ["persona", 9]]),
  v("step 1 minus only the form's bottom padding", [["voice", 9], ["persona", 9]]),
];

// ── 1. Presence: each planted difference is RED, naming the tile ──────────
{
  const planted = [...equal.slice(0, 3), v("planted", [["voice", 9], ["persona", 209]])];
  const p = landingProblems(planted, TILES);
  assert.equal(p.length, 1, `one red line: ${p.join(" | ")}`);
  assert.match(p[0], /^persona: the landing differs/);
  assert.match(p[0], /planted 209/);
}
{
  const missing = [...equal.slice(0, 3), v("no read", [["voice", 9]])];
  const p = landingProblems(missing, TILES);
  assert.deepEqual(p, ["persona: no landing read with no read"]);
  const nulled = [...equal.slice(0, 3), v("null read", [["voice", null], ["persona", 9]])];
  assert.deepEqual(landingProblems(nulled, TILES), ["voice: no landing read with null read"]);
  const nan = [...equal.slice(0, 3), v("NaN read", [["voice", Number.NaN], ["persona", 9]])];
  assert.deepEqual(landingProblems(nan, TILES), ["voice: no landing read with NaN read"]);
}
{
  // just past the tolerance is RED
  const off = [equal[0], v("off", [["voice", 9 + LANDING_TOLERANCE_PX + 0.5], ["persona", 9]])];
  assert.equal(landingProblems(off, TILES).length, 1);
}

// ── 2. Equal (within the tolerance) → green ──────────────────────────────
assert.deepEqual(landingProblems(equal, TILES), []);
assert.deepEqual(landingProblems([equal[0], v("within", [["voice", 9 + LANDING_TOLERANCE_PX], ["persona", 9 - LANDING_TOLERANCE_PX]])], TILES), []);

// ── 3. Never vacuous ─────────────────────────────────────────────────────
assert.ok(landingProblems([equal[0]], TILES).some((x) => /at least 2 variants/.test(x)));
assert.ok(landingProblems(equal, []).some((x) => /no tile/.test(x)));

console.log("browser-landing-equal: ok");
