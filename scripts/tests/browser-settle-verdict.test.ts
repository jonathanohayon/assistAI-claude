// Suite 91's normal-motion settle verdict (scripts/tests/browser/settle-verdict.ts):
// AT MOST ONE scroll write after the 300 ms mark, and that write IS the
// landing (on the page's final scrollY within 0.5 px, nothing after it); the
// landing write no later than the 400 ms ceiling.
// Run with:  npx tsx scripts/tests/browser-settle-verdict.test.ts
import assert from "node:assert/strict";

import { LANDING_CEILING_MS, OLD_ENDING_LATE_MS, OLD_ENDING_STEP_PX, SMOOTH_MS, oldEndingPlant, settleVerdict, type SettleFrame, type SettleWrite } from "./browser/settle-verdict";

const HEADER = 69;
const TARGET = 1058;
/**
 * An animated open: one write per frame every 40 ms (ease towards TARGET),
 * then `pre` (still moving), then `land` (on TARGET unless `landTo`), then
 * the fade tail to 700 ms. Frames read scrollY after each write.
 */
function open(pre: number, land: number, landTo = TARGET): { frames: SettleFrame[]; writes: SettleWrite[] } {
  const frames: SettleFrame[] = [];
  const writes: SettleWrite[] = [];
  let y = 0;
  for (let t = 20; t < pre && t < 300; t += 40) {
    y += 100;
    writes.push({ t, kind: "window.scrollTo", to: y });
    frames.push({ t, top: 900 - y, y });
  }
  writes.push({ t: pre, kind: "window.scrollTo", to: 1054 });
  frames.push({ t: pre, top: 90, y: 1054 });
  writes.push({ t: land, kind: "window.scrollTo", to: landTo });
  frames.push({ t: land, top: 83, y: landTo });
  for (let t = land + 23; t <= 700; t += 23) frames.push({ t, top: 78, y: landTo });
  return { frames, writes };
}
const verdict = (o: { frames: SettleFrame[]; writes: SettleWrite[] }) => settleVerdict(o.frames, HEADER, o.writes);

// The 09/12 fr 1280 run: the write before the landing at 282 ms, the landing at 327 ms → pass.
{
  const v = verdict(open(282, 327));
  assert.equal(v.problem, null, String(v.problem));
  assert.equal(v.preLanding, 282);
  assert.equal(v.landing, 327);
  assert.equal(v.after, 1);
  console.log("ok: 282 / 327 → pass (ONE write after 300 ms, and it is the landing)");
}

// One write after 300 ms that IS the landing (a slow frame under load: 309 ms) → pass.
{
  const v = verdict(open(283, 309));
  assert.equal(v.problem, null, String(v.problem));
  console.log("ok: one write after 300 ms on target (309 ms) → pass");
}

// A landing BEFORE 300 ms (0 writes after) → pass.
{
  const v = verdict(open(250, 284));
  assert.equal(v.problem, null, String(v.problem));
  assert.equal(v.after, 0);
  console.log("ok: landing at 284 ms (0 writes after 300 ms) → pass");
}

// Two writes after 300 ms → fail (the old animation: 351 then 396).
{
  const v = verdict(open(351, 396));
  assert.match(String(v.problem), /2 scroll writes after 300 ms/);
  console.log("ok: writes at 351 + 396 ms → fail (the old late-landing animation)");
}

// The suite's old-animation plant: the app lands by 300, then 2 late scrollBy steps → fail.
{
  const o = open(250, 284);
  o.writes.push({ t: 350, kind: "window.scrollBy", to: TARGET + 2 }, { t: 396, kind: "window.scrollBy", to: TARGET + 4 });
  o.frames = o.frames.map((f) => (f.t >= 396 ? { ...f, y: TARGET + 4 } : f.t >= 350 ? { ...f, y: TARGET + 2 } : f));
  assert.match(String(verdict(o).problem), /2 scroll writes after 300 ms/);
  console.log("ok: the planted old ending (two writes after 300 ms) → fail");
}

// One write after 300 ms that is NOT on target (the page ends elsewhere) → fail.
{
  const o = open(282, 327);
  o.frames = o.frames.map((f) => (f.t > 327 ? { ...f, y: TARGET + 3 } : f));
  const v = verdict(o);
  assert.match(String(v.problem), /write after 300 ms \(at 327 ms, to 1058\) is not the landing: the page ends at scrollY 1061/);
  // and an unknowable destination (scrollIntoView) after 300 ms → fail
  const p = open(250, 284);
  p.writes.push({ t: 320, kind: "Element.scrollIntoView", to: Number.NaN });
  assert.match(String(verdict(p).problem), /is not the landing/);
  console.log("ok: one write after 300 ms off target (or of unknown destination) → fail");
}

// A landing at 420 ms (past the ceiling) → fail.
{
  const v = verdict(open(290, 420));
  assert.match(String(v.problem), new RegExp(`landing write came at 420 ms > the ${LANDING_CEILING_MS} ms ceiling`));
  console.log(`ok: landing at 420 ms → fail (the ${LANDING_CEILING_MS} ms ceiling)`);
}

// The heading out of the band → fail, whatever the timing.
{
  const o = open(282, 327);
  o.frames = o.frames.map((f, i, a) => (i === a.length - 1 ? { ...f, top: 40 } : f));
  assert.match(String(verdict(o).problem), /the heading ends at 40px/);
  console.log("ok: the heading ending under the header → fail");
}

// No write at all, or not animated → fail (never a vacuous pass).
{
  const o = open(282, 327);
  assert.match(String(settleVerdict(o.frames, HEADER, []).problem), /no page scroll write/);
  const flat = { frames: o.frames.map((f) => ({ ...f, y: TARGET })), writes: [{ t: 20, kind: "window.scrollTo", to: TARGET }] };
  assert.match(String(verdict(flat).problem), /not animated/);
  console.log("ok: no write / not animated → fail");
}

// Suite 91's timed old-ending plant (oldEndingPlant): both writes past the window BY CONSTRUCTION
// (read from SMOOTH_MS, never retyped), visible (24 px off the landing, then back), and the verdict
// on an app that landed in time + the plant is RED for the late writes (not for the heading's band).
{
  const [a, b] = OLD_ENDING_LATE_MS;
  assert.deepEqual([a, b], [SMOOTH_MS + 150, SMOOTH_MS + 300], "the plant's late times: the window + 150 / + 300 ms");
  assert.ok(a > LANDING_CEILING_MS && b > a, "both past the window and past the landing ceiling, in order");
  const plant = oldEndingPlant(TARGET);
  assert.ok(plant.every((w) => w.t > SMOOTH_MS), "every planted write is past SMOOTH_MS");
  assert.equal(plant[0].to, TARGET - OLD_ENDING_STEP_PX, "the first late write moves the page OFF the landing");
  assert.ok(OLD_ENDING_STEP_PX >= 8, "a visible step");
  assert.equal(plant[1].to, TARGET, "the second is the late landing back on the app's position");
  const o = open(250, 284);
  o.writes.push(...plant);
  o.frames = o.frames.map((f) => (f.t >= plant[0].t && f.t < plant[1].t ? { ...f, y: TARGET - OLD_ENDING_STEP_PX, top: f.top + OLD_ENDING_STEP_PX } : f));
  const v = verdict(o);
  assert.equal(v.after, 2, "the sensor sees both late writes");
  assert.match(String(v.problem), new RegExp(`^2 scroll writes after ${SMOOTH_MS} ms .*: ${a} ms, ${b} ms`));
  // Presence of the pass side: the same app run WITHOUT the plant passes (the plant alone turns it RED).
  assert.equal(verdict(open(250, 284)).problem, null);
  console.log(`ok: the timed plant (${a} / ${b} ms, past SMOOTH_MS=${SMOOTH_MS}; 24 px off then back) → RED for 2 late writes; without it → pass`);
}

console.log("ALL BROWSER-SETTLE-VERDICT TESTS PASSED");
