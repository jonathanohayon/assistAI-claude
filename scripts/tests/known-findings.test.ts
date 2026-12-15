// The known findings (scripts/tests/browser/known-findings.ts, VP 15/12): each names its board item,
// ONE expiry (read from one place), and past it the suite goes RED. A fixed clock, no network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import * as KF from "./browser/known-findings";
import { KNOWN_FINDINGS, WEBKIT_ESCAPE_ROUNDS_FLOOR, knownFinding } from "./browser/known-findings";

const root = path.resolve(__dirname, "..", "..");

// Each line names the finding and its board item; there is NO expiry (Jonathan 15/12: Safari is not a gate).
for (const id of ["V5", "V6"] as const) {
  const line = knownFinding(id, "detail");
  assert.ok(line.startsWith(`KNOWN FINDING ${id} `), `${id}: the line names the finding`);
  assert.ok(line.includes("PVTI_") && line.includes("Project 2"), `${id}: the line names its board item`);
}
assert.ok(!("KNOWN_FINDINGS_EXPIRE" in KF), "no expiry is exported any more");
assert.doesNotThrow(() => knownFinding("V5", "detail"), "a recorded finding never turns the suite red by date");
assert.equal(WEBKIT_ESCAPE_ROUNDS_FLOOR, 16, "VP's WebKit Escape floor: 16");
assert.deepEqual(Object.keys(KNOWN_FINDINGS).sort(), ["V5", "V6"], "exactly the listed findings (V4 fixed: asserted on WebKit again; V6: the contrast presence off macOS Chromium)");

// ONE place: suite 93 reads the expiry / floor / lines from this module only (no date or floor literal of its own,
// no hand-written « KNOWN FINDING » line).
const suite = readFileSync(path.join(root, "scripts/tests/browser/93-public-landing.browser.test.ts"), "utf8");
assert.ok(!/2027-01-15|15 January 2027/.test(suite), "suite 93 carries no expiry date of its own");
assert.ok(!/`KNOWN FINDING|"KNOWN FINDING/.test(suite), "suite 93 writes no « KNOWN FINDING » line by hand (knownFinding() only)");
assert.ok(/knownFinding\("V5"/.test(suite), "suite 93 records V5 through knownFinding()");
assert.ok(!/knownFinding\("V4"/.test(suite), "suite 93 no longer records V4 (fixed: asserted on both engines)");
assert.ok(/knownFinding\("V6"/.test(suite), "suite 93 records V6 through knownFinding()");
// V6 is gated on the presence RESULT, not on the engine: no « ENGINE !== "webkit" » contrast gate is left.
assert.ok(!/ENGINE !== "webkit"\) \{\s*\/\/ ── \((c|d)\)/.test(suite), "suite 93's contrast sections are not gated on the engine name");
assert.ok(/contrastSensorRed = planted\.p05 < MIN_GRAPHIC_RATIO/.test(suite), "suite 93's contrast verdicts are gated on the presence control's RED");
assert.ok(/WEBKIT_ESCAPE_ROUNDS_FLOOR/.test(suite), "suite 93 reads the WebKit floor from the module");
console.log("✓ known findings: each names its board item; no expiry (Safari not a gate); one place; floor 16");
