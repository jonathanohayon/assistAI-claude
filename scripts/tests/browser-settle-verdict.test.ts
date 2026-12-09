// Suite 91's normal-motion settle verdict (scripts/tests/browser/settle-verdict.ts):
// the frame before the landing at <= 300 ms, the landing the next frame, and
// the landing no later than the 400 ms ceiling.
// Run with:  npx tsx scripts/tests/browser-settle-verdict.test.ts
import assert from "node:assert/strict";

import { LANDING_CEILING_MS, settleVerdict, type SettleFrame } from "./browser/settle-verdict";

const HEADER = 69;
/** A trace: animated positions, then `pre` (still moving) and `land` (the final scrollY), then the fade tail. */
function trace(pre: number, land: number): SettleFrame[] {
  const f: SettleFrame[] = [];
  let y = 0;
  for (let t = 20; t < pre; t += 40) f.push({ t, top: 900 - y, y: (y += 100) });
  f.push({ t: pre, top: 90, y: 1054 });
  f.push({ t: land, top: 83, y: 1058 });
  for (let t = land + 23; t <= 700; t += 23) f.push({ t, top: 78, y: 1058 });
  return f;
}

// The 09/12 fr 1280 run: the frame before the landing at 282 ms, the landing at 327 ms → pass.
const ok1 = settleVerdict(trace(282, 327), HEADER);
assert.equal(ok1.problem, null, String(ok1.problem));
assert.equal(ok1.preLanding, 282);
assert.equal(ok1.landing, 327);
console.log("ok: pre-landing 282 ms + landing 327 ms → pass (a slow last frame is the next frame)");

// The old animation: its frame before the landing at 351 ms → fail.
const old = settleVerdict(trace(351, 396), HEADER);
assert.match(String(old.problem), /before the landing came at 351 ms > 300 ms/);
console.log("ok: pre-landing 351 ms → fail (the old late-landing animation)");

// A landing past the ceiling (a frame that never came in time) → fail.
const late = settleVerdict(trace(290, 420), HEADER);
assert.match(String(late.problem), new RegExp(`landing frame came at 420 ms > the ${LANDING_CEILING_MS} ms ceiling`));
console.log(`ok: landing at 420 ms → fail (the ${LANDING_CEILING_MS} ms sanity ceiling)`);

// The heading out of the band → fail, whatever the timing.
const off = settleVerdict(trace(282, 327).map((f, i, a) => (i === a.length - 1 ? { ...f, top: 40 } : f)), HEADER);
assert.match(String(off.problem), /the heading ends at 40px/);
console.log("ok: the heading ending under the header → fail");

console.log("ALL BROWSER-SETTLE-VERDICT TESTS PASSED");
