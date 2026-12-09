// The tile-open reveal (app/[locale]/dashboard/config/tile-reveal.ts): the
// opened panel's heading lands TILE_REVEAL_GAP_PX under the sticky header,
// whatever the page's scroll before the open, with room for a short panel.
// The browser proof (real layout, fr/he × 390/1280) is the browser suite
// 91-tile-open.
// Run with:  npx tsx scripts/tests/tile-reveal.test.ts
import assert from "node:assert/strict";

import { TILE_REVEAL_GAP_PX, planTileReveal, revealBehavior, shouldReveal, type RevealMeasures } from "../../app/[locale]/dashboard/config/tile-reveal";

// A page in document coordinates: header 65 px (sticky), the panel room
// wrapper at docTop, `wrapperH` tall, `below` px of page after it.
type Page = { header: number; docTop: number; wrapperH: number; below: number; viewport: number; headingOffset: number };
const measures = (p: Page, scrollY: number): RevealMeasures => ({
  headingOffset: p.headingOffset,
  wrapperTop: p.docTop - scrollY,
  wrapperBottom: p.docTop + p.wrapperH - scrollY,
  scrollY,
  scrollHeight: p.docTop + p.wrapperH + p.below,
  viewportHeight: p.viewport,
  headerBottom: p.header,
});
/** Where the heading lands after applying the plan the way the page does (room first, then the scroll, clamped by the page end). */
function land(p: Page, scrollY: number): number {
  const plan = planTileReveal(measures(p, scrollY));
  const wrapperH = Math.max(p.wrapperH, plan.wrapperMinHeight);
  const maxScroll = p.docTop + wrapperH + p.below - p.viewport;
  const y = Math.min(plan.scrollTo, Math.max(0, maxScroll));
  return p.docTop + p.headingOffset - y;
}

const tall: Page = { header: 65, docTop: 1500, wrapperH: 1800, below: 150, viewport: 844, headingOffset: 1 };

// 1. The heading lands at header + gap, from any starting scroll (5 starts).
const starts = [0, 300, 900, 1500, 2600];
const landings = starts.map((y) => land(tall, y));
assert.deepEqual(new Set(landings), new Set([65 + TILE_REVEAL_GAP_PX]), `one landing from every start: ${landings.join(", ")}`);
console.log(`ok: a tall panel's heading lands at ${65 + TILE_REVEAL_GAP_PX}px (header 65 + gap) from ${starts.length} different starting scrolls`);

// 2. A tall panel needs no extra room.
assert.equal(planTileReveal(measures(tall, 0)).wrapperMinHeight <= tall.wrapperH, true, "a tall panel keeps its own height");
console.log("ok: a tall panel needs no extra room (min-height <= its height)");

// 3. A SHORT panel at the page end: without room the page stops early
//    (presence: the heading would land low); with the plan's room it lands right.
const short: Page = { header: 73, docTop: 1200, wrapperH: 220, below: 120, viewport: 800, headingOffset: 1 };
const noRoomMax = short.docTop + short.wrapperH + short.below - short.viewport;
const noRoomLanding = short.docTop + short.headingOffset - Math.min(planTileReveal(measures(short, 0)).scrollTo, noRoomMax);
assert.ok(noRoomLanding > 73 + 24, `presence: without the room a short panel's heading lands low (${noRoomLanding}px)`);
console.log(`ok: presence: without the room, a short panel's heading would land at ${noRoomLanding}px (page end)`);
for (const y of [0, 400, noRoomMax]) assert.equal(land(short, y), 73 + TILE_REVEAL_GAP_PX, `short panel from ${y}`);
console.log(`ok: with the plan's room, a short panel's heading lands at ${73 + TILE_REVEAL_GAP_PX}px from 3 starts`);

// 4. The room is exact: the page end reaches the viewport bottom at the target.
{
  const plan = planTileReveal(measures(short, 0));
  const end = short.docTop + plan.wrapperMinHeight + short.below;
  assert.equal(end - plan.scrollTo, short.viewport, "page end at the viewport bottom");
  console.log("ok: the room is exact (page end meets the viewport bottom, no extra blank)");
}

// 5. No sticky header (another layout): the heading lands at the gap.
assert.equal(planTileReveal({ ...measures(tall, 0), headerBottom: null }).targetTop, TILE_REVEAL_GAP_PX);
console.log("ok: no sticky header → the heading lands at the gap");

// 6. Reduced motion: instant (never animated); smooth otherwise.
assert.equal(revealBehavior(true), "instant");
assert.equal(revealBehavior(false), "smooth");
console.log("ok: reduced motion → instant, otherwise smooth");

// 7. One reveal per explicit open; never for a refused save's tile, a closed panel, a served request.
assert.equal(shouldReveal({ seq: 1, tile: "persona" }, "persona", 0), true);
assert.equal(shouldReveal({ seq: 1, tile: "persona" }, "persona", 1), false, "a served request is not replayed");
assert.equal(shouldReveal({ seq: 2, tile: "business" }, "business", 2), false, "a refused save reopening the last opened tile does not reveal");
assert.equal(shouldReveal({ seq: 3, tile: "voice" }, null, 2), false, "a closed panel");
assert.equal(shouldReveal({ seq: 3, tile: "voice" }, "notifs", 2), false, "another tile than requested");
assert.equal(shouldReveal(null, "voice", 0), false, "no request");
console.log("ok: one reveal per explicit open; none for a served request, a refused save, a closed panel");

// 8. Presence control of the 09/12 defect, modelled: the old open had TWO
//    writers (the grid scrolled a frame later, the panel scrolled only when
//    off-screen); their ORDER decided the landing. The model sees two
//    landings for the two orders; the plan has one writer and one landing.
{
  const gridTop = 700; // the tile grid's document top (hero + live test above it)
  const panel = tall.docTop; // the panel under a ~800 px grid
  const old = (order: ("grid" | "panel")[]) => {
    let y = 0;
    for (const w of order) {
      if (w === "grid") y = gridTop - 96; // tilesRef.scrollIntoView, scroll-mt-24
      if (w === "panel" && panel - y >= tall.viewport - 96) y = panel - 96; // only if off-screen
    }
    return panel + tall.headingOffset - y;
  };
  const a = old(["panel", "grid"]);
  const b = old(["grid", "panel"]);
  assert.notEqual(a, b, "presence: the old two writers land at two places depending on order");
  assert.ok(a > 65 + 24 || b > 65 + 24, "presence: one old order leaves the heading far from the header");
  console.log(`ok: presence: the old two-writer open lands at ${a}px or ${b}px by order; the plan lands at ${land(tall, 0)}px`);
}

console.log("ALL TILE-REVEAL TESTS PASSED");
