// lib/ui/bar-height-vars.ts: the centre drawer's sticky header / footer
// heights written on its scroll container (its scroll-padding reads them),
// kept current on resize, removed on cleanup. Fakes only, no DOM.
// No DB. Run with:  npx tsx scripts/tests/bar-height-vars.test.ts
import { readFileSync } from "node:fs";
import path from "node:path";

import assert, { assertCount } from "./lib/counting-assert";

import { trackBarHeights } from "../../lib/ui/bar-height-vars";

const vars = new Map<string, string>();
const target = { style: { setProperty: (k: string, v: string) => void vars.set(k, v), removeProperty: (k: string) => void vars.delete(k) } };
const bar = (h: number) => ({ h, getBoundingClientRect() { return { height: this.h }; } });
let fire: () => void = () => {};
const observed: unknown[] = [];
let disconnected = 0;
class FakeRO {
  constructor(cb: () => void) {
    fire = cb;
  }
  observe(el: unknown) {
    observed.push(el);
  }
  disconnect() {
    disconnected++;
  }
}

const head = bar(76.2);
const foot = bar(132.5);
const stop = trackBarHeights(target, [{ el: head, varName: "--drawer-head-h" }, { el: foot, varName: "--drawer-foot-h" }, { el: null, varName: "--gone" }], FakeRO);
assert.deepEqual([...vars], [["--drawer-head-h", "77px"], ["--drawer-foot-h", "133px"]], "the real heights, rounded up, at once; a missing bar is skipped");
assert.deepEqual(observed, [head, foot], "both bars observed");
foot.h = 180;
fire();
assert.equal(vars.get("--drawer-foot-h"), "180px", "a resize (the footer wraps) rewrites the variable");
stop();
assert.equal(disconnected, 1, "cleanup disconnects the observer");
assert.equal(vars.size, 0, "cleanup removes the variables");

// The drawer uses it: its scroll container reads both variables as scroll-padding.
const src = readFileSync(path.join(__dirname, "..", "..", "app/[locale]/dashboard/config/centres-section.tsx"), "utf8");
assert.match(src, /data-drawer-scroll=""\s+className="[^"]*\bscroll-pt-\[var\(--drawer-head-h,0px\)\] scroll-pb-\[var\(--drawer-foot-h,0px\)\][^"]*overflow-y-auto/, "the drawer's scroll container: scroll-padding from the bars' variables");
assert.match(src, /trackBarHeights\(panel, \[\s*\{ el: headRef\.current, varName: "--drawer-head-h" \},\s*\{ el: footRef\.current, varName: "--drawer-foot-h" \},?\s*\]\)/, "the drawer tracks its header and footer");

console.log(`bar-height-vars: ${assertCount()} checks passed`);
