// The MEASURED per-minute figure of the admin engine dropdowns (issue #675,
// VP 15/12): lib/finance/measured-per-minute.ts foldMeasuredPerMinute and its
// place in lib/finance/rates.ts perMinuteDisplay.
//   1. Σ the worker's cost / Σ minutes per (engine, model), on a MIXED set:
//      calls with a missing or zero cost, no minutes, no model or an unknown
//      engine are left out of BOTH sums. A mutant that keeps a zero-cost
//      call's minutes gives another figure, and this test would see it.
//   2. The sample: ≥ 10 calls AND ≥ 30 minutes of what REMAINS. One call or
//      one second short → no figure (each threshold, both sides).
//   3. The precedence: stored > measured > code > null; measured needs the
//      option's model (no "*"); a pair below the sample falls to the code.
// Pure; mock figures only.
// Run with:  npx tsx scripts/tests/measured-per-minute.test.ts
import assert from "node:assert/strict";

import {
  MEASURED_MIN_CALLS,
  MEASURED_MIN_SECONDS,
  MEASURED_WINDOW_DAYS,
  foldMeasuredPerMinute,
  measuredFor,
  measuredKey,
  type MeasuredCallRow,
} from "../../lib/finance/measured-per-minute";
import { PER_MINUTE_CODE_FIGURES, perMinuteDisplay, type PerMinuteUsd } from "../../lib/finance/rates";

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

const OAI = "gpt-realtime-2.1";
const GROK = "grok-voice-3.0";
const call = (provider: string | null, model: string | null, seconds: number | null, costUsd: number | null): MeasuredCallRow => ({ provider, model, seconds, costUsd });

// ── 0. The VP's numbers ───────────────────────────────────────────────────
assert.equal(MEASURED_WINDOW_DAYS, 30);
assert.equal(MEASURED_MIN_CALLS, 10);
assert.equal(MEASURED_MIN_SECONDS, 30 * 60);
ok("constants: 30-day window, ≥ 10 calls, ≥ 30 min");

// ── 1. A mixed set ────────────────────────────────────────────────────────
// 12 good OpenAI calls of 200 s at $0.20 each: 2400 s = 40 min, $2.40 → $0.06 / min.
const good = Array.from({ length: 12 }, () => call("openai", OAI, 200, 0.2));
const noise = [
  call("openai", OAI, 600, 0), // zero cost (a failed report)
  call("openai", OAI, 600, null), // no cost (an old row)
  call("openai", OAI, 0, 0.5), // a cost but no minutes
  call("openai", null, 300, 0.3), // no model
  call("openai", "  ", 300, 0.3), // a blank model
  call("unknown", OAI, 300, 0.3), // engine unresolved
  call(null, OAI, 300, 0.3),
  call("openai", OAI, Number.NaN, 0.3),
  call("openai", OAI, 300, -1),
];
const mixed = foldMeasuredPerMinute([...good, ...noise]);
const fig = measuredFor(mixed, "openai", OAI);
assert.ok(fig, "the good calls meet the sample");
assert.equal(fig.calls, 12);
assert.equal(fig.minutes, 40);
assert.ok(Math.abs(fig.usdPerMinute - 0.06) < 1e-12, `got ${fig.usdPerMinute}`);
assert.equal(fig.windowDays, MEASURED_WINDOW_DAYS);
assert.deepEqual(foldMeasuredPerMinute(good).get(measuredKey("openai", OAI)), fig, "the noise changes nothing");
// The sensor: the mutant (a zero / missing cost call's minutes kept) gives ANOTHER figure.
const mutantSeconds = 2400 + 600 + 600;
const mutant = 2.4 / (mutantSeconds / 60);
assert.notEqual(Math.round(mutant * 1e6), Math.round(fig.usdPerMinute * 1e6), "the mutant's figure differs: the test can see it");
// And one zero-cost call (its minutes) is enough to move it: presence control on the real fold.
const leaky = foldMeasuredPerMinute([...good, call("openai", OAI, 600, 0.000001)]).get(measuredKey("openai", OAI))!;
assert.notEqual(Math.round(leaky.usdPerMinute * 1e6), Math.round(fig.usdPerMinute * 1e6), "a counted call moves the figure");
ok("mixed set: missing / zero cost, no minutes, no model, unknown engine → out of BOTH sums; the mutant's figure differs");

// Engines stay apart; a model's figure never feeds another model.
const two = foldMeasuredPerMinute([...good, ...Array.from({ length: 10 }, () => call("xai", GROK, 180, 0.24))]);
assert.equal(two.size, 2);
assert.ok(Math.abs(measuredFor(two, "xai", GROK)!.usdPerMinute - 0.08) < 1e-12);
assert.equal(measuredFor(two, "openai", "gpt-realtime-mini"), null);
assert.equal(measuredFor(two, "gemini", OAI), null);
ok("per (engine, model): two engines → two figures; another model → none");

// ── 2. The sample, each threshold both sides ──────────────────────────────
const n = (count: number, secondsEach: number) => Array.from({ length: count }, () => call("openai", OAI, secondsEach, 0.1));
assert.equal(measuredFor(foldMeasuredPerMinute(n(10, 180)), "openai", OAI)?.calls, 10, "10 calls, 30 min exactly → shown");
assert.equal(measuredFor(foldMeasuredPerMinute(n(9, 400)), "openai", OAI), null, "9 calls (60 min) → none");
assert.equal(measuredFor(foldMeasuredPerMinute(n(10, 179.9)), "openai", OAI), null, "10 calls, 29.98 min → none");
assert.equal(measuredFor(foldMeasuredPerMinute([...n(9, 400), call("openai", OAI, 400, 0)]), "openai", OAI), null, "a zero-cost 10th call does not reach the sample");
assert.equal(measuredFor(foldMeasuredPerMinute([]), "openai", OAI), null);
assert.equal(measuredFor(null, "openai", OAI), null);
assert.equal(measuredFor(foldMeasuredPerMinute(n(10, 180)), "openai", null), null, "no model → none");
ok("sample: ≥ 10 calls AND ≥ 30 min of what remains, each side of each threshold");

assert.equal(measuredFor(foldMeasuredPerMinute(n(10, 200.04)), "openai", OAI)!.minutes, 33.3, "minutes rounded to 1 decimal");
ok("minutes rounded to 1 decimal; usdPerMinute unrounded");

// ── 3. The precedence in perMinuteDisplay ─────────────────────────────────
const measured = foldMeasuredPerMinute([...good, ...Array.from({ length: 10 }, () => call("xai", GROK, 180, 0.3))]);
const storedOai: PerMinuteUsd = { openai: { [OAI]: 0.07 }, gemini: {}, xai: {} };
assert.deepEqual(perMinuteDisplay(storedOai, "openai", OAI, undefined, measured), { usdPerMinute: 0.07, source: "stored" }, "stored beats measured");
assert.deepEqual(
  perMinuteDisplay(null, "openai", OAI, undefined, measured),
  { usdPerMinute: fig.usdPerMinute, source: "measured", calls: 12, minutes: 40, windowDays: 30 },
  "measured beats code",
);
assert.equal(perMinuteDisplay(null, "xai", GROK, undefined, measured)!.source, "measured", "a published code figure is beaten too");
assert.deepEqual(
  perMinuteDisplay(null, "openai", OAI, undefined, foldMeasuredPerMinute(n(9, 400))),
  { usdPerMinute: PER_MINUTE_CODE_FIGURES.openai[OAI]!.usd, source: "code", kind: "floor" },
  "below the sample → the code figure",
);
assert.deepEqual(perMinuteDisplay(null, "openai", OAI), perMinuteDisplay(null, "openai", OAI, undefined, null), "no measured map = today's result");
assert.equal(perMinuteDisplay(null, "openai", "gpt-realtime-mini", undefined, measured), null, "no figure anywhere → null");
const storedStar: PerMinuteUsd = { openai: {}, gemini: {}, xai: { "*": 0.09 } };
assert.deepEqual(perMinuteDisplay(storedStar, "xai", GROK, undefined, measured), { usdPerMinute: 0.09, source: "stored" }, "a stored * beats measured");
ok("precedence: stored (model or *) > measured > code > null; below the sample → code; no map → unchanged");

console.log(`measured-per-minute: all assertions passed (${groups} groups)`);
