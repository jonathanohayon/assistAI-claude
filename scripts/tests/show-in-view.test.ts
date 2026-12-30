// A refusal shown under its button is brought into view, only when it is not already fully visible.
// The helper runs on fake elements; the three places that show a refusal use it.
// Run with:  npx tsx scripts/tests/show-in-view.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { showInView } from "../../lib/show-in-view";

const read = (p: string) => readFileSync(join(new URL("../../", import.meta.url).pathname, p), "utf8");
const g = globalThis as Record<string, unknown>;
let frames: (() => void)[] = [];
g.window = { innerHeight: 800 };
g.requestAnimationFrame = (f: () => void) => frames.push(f);

function shown(top: number, bottom: number, isConnected = true): unknown[] {
  const calls: unknown[] = [];
  const el = { isConnected, getBoundingClientRect: () => ({ top, bottom }), scrollIntoView: (o: unknown) => calls.push(o), focus: () => assert.fail("the focus never moves") };
  frames = [];
  assert.equal(showInView(el as unknown as HTMLElement), undefined, "a ref callback returns nothing");
  assert.equal(calls.length, 0, "after the page has settled, not during the render");
  for (const f of frames) f();
  return calls;
}
// « nearest »: the smallest move, so the button above stays in sight. No behaviour given: the site's own setting for less motion applies.
const MOVED = [{ block: "nearest" }];
assert.deepEqual(shown(780, 830), MOVED, "cut by the bottom");
assert.deepEqual(shown(855, 898), MOVED, "below the screen");
assert.deepEqual(shown(-20, 20), MOVED, "cut by the top");
assert.deepEqual(shown(0, 800), [], "just fully visible");
assert.deepEqual(shown(300, 340), [], "fully visible");
assert.deepEqual(shown(855, 898, false), [], "gone meanwhile");
assert.equal(showInView(null), undefined, "the element leaves");

assert.match(read("app/[locale]/dashboard/billing/payment-notices.tsx"), /<div ref=\{showInView\} role="alert" data-payment-start-error=/, "reception's window and the trial-end page");
assert.match(read("components/vox/OrderPlan.tsx"), /<p ref=\{showInView\} className="vx-note vx-billing__order-error"/, "vox, every refusal");
console.log("show-in-view: ok");
