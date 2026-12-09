// The tile-open reveal (app/[locale]/dashboard/config/tile-reveal.ts): the
// opened panel's heading lands TILE_REVEAL_GAP_PX under the sticky header,
// whatever the page's scroll before the open, with room for a short panel.
// The browser proof (real layout, fr/he × 390/1280) is the browser suite
// 91-tile-open.
// Run with:  npx tsx scripts/tests/tile-reveal.test.ts
import assert from "node:assert/strict";

import { TILE_REVEAL_BAND_PX, TILE_REVEAL_GAP_PX, TILE_REVEAL_HOLD_MS, TILE_REVEAL_SMOOTH_MS, INTENT_EVENTS, holdStep, holdTarget, liveRevealTarget, revealFinalFrame, yieldsToIntent, planTileReveal, revealDurationMs, revealScrollAt, shouldReveal, type RevealMeasures } from "../../app/[locale]/dashboard/config/tile-reveal";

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

// 6. Reduced motion: instant (0 ms); otherwise a smooth scroll of BOUNDED duration.
assert.equal(revealDurationMs(true), 0);
assert.equal(revealDurationMs(false), TILE_REVEAL_SMOOTH_MS);
assert.ok(TILE_REVEAL_SMOOTH_MS <= 300, "the smooth reveal lasts at most 300 ms");
assert.equal(revealScrollAt(100, 900, 0, 300), 100, "starts at from");
assert.equal(revealScrollAt(100, 900, 300, 300), 900, "exactly at to when the duration ends");
assert.equal(revealScrollAt(100, 900, 5000, 300), 900, "stays at to after");
assert.equal(revealScrollAt(100, 900, -16, 300), 100, "a frame stamped before the start stays at from");
assert.equal(revealScrollAt(100, 900, 10, 0), 900, "0 ms = instant");
{
  let prev = 100;
  for (let ms = 0; ms <= 300; ms += 16) {
    const y = revealScrollAt(100, 900, ms, 300);
    assert.ok(y >= prev && y <= 900, `monotonic toward the target at ${ms} ms`);
    prev = y;
  }
  assert.ok(revealScrollAt(900, 100, 150, 300) < 900 && revealScrollAt(900, 100, 150, 300) > 100, "upward too");
}
console.log(`ok: reduced motion → instant; otherwise ${TILE_REVEAL_SMOOTH_MS} ms ease-out, monotonic, exactly at the target when it ends`);

// 6b. A heading already in the band [header, header + band]: NO scroll, no room.
for (const top of [65, 65 + TILE_REVEAL_GAP_PX, 65 + TILE_REVEAL_BAND_PX]) {
  const p = planTileReveal({ ...measures(tall, 0), wrapperTop: top - tall.headingOffset, scrollY: 1234 });
  assert.equal(p.scroll, false, `heading at ${top}px (header 65) is in place`);
  assert.equal(p.scrollTo, 1234, "scroll position unchanged");
  assert.equal(p.wrapperMinHeight, 0, "no room change");
}
for (const top of [64, 65 + TILE_REVEAL_BAND_PX + 1, -400, 700]) {
  assert.equal(planTileReveal({ ...measures(tall, 0), wrapperTop: top - tall.headingOffset, scrollY: 1234 }).scroll, true, `heading at ${top}px scrolls`);
}
console.log(`ok: a heading already within [header, header + ${TILE_REVEAL_BAND_PX}] px is not moved (scroll unchanged); just outside it is`);

// 6c. The hold (a cold ?tile= load still mounting): a layout shift above the
//     heading is corrected; any foreign scroll stops the hold; it ends in time.
{
  const base = { headingTop: 73, target: 73, scrollY: 1000, expectedScrollY: 1000, elapsedMs: 100 };
  assert.deepEqual(holdStep(base), { kind: "keep" }, "in place: keep");
  assert.deepEqual(holdStep({ ...base, headingTop: 73.3 }), { kind: "keep" }, "sub-half-pixel: keep");
  assert.deepEqual(holdStep({ ...base, headingTop: 273 }), { kind: "correct", scrollTo: 1200 }, "200 px pushed down by content above → scroll 200 down");
  assert.deepEqual(holdStep({ ...base, headingTop: -127 }), { kind: "correct", scrollTo: 800 }, "content above shrank → scroll up");
  assert.deepEqual(holdStep({ ...base, headingTop: 273, scrollY: 1200 }), { kind: "stop" }, "someone else scrolled: yield (never fight a scroll)");
  assert.deepEqual(holdStep({ ...base, headingTop: 273, elapsedMs: TILE_REVEAL_HOLD_MS + 1 }), { kind: "stop" }, "the hold ends");
  assert.equal(holdTarget(70, 65, 73), 70, "landed in the band: held there (no twitch to the gap)");
  assert.equal(holdTarget(400, 65, 73), 73, "landed low (page too short then): held toward the target");
  assert.equal(holdTarget(60, 65, 73), 73, "under the header: toward the target");
  console.log(`ok: the hold corrects a layout shift above the heading, yields to any foreign scroll, ends after ${TILE_REVEAL_HOLD_MS} ms; keeps an in-band landing as is`);
}

// 6d. The VP's hold conditions: yields on the first sign of intent; a hard
//     bound; a write only for a drift (none at 0).
{
  for (const type of ["wheel", "touchstart", "touchmove", "pointerdown"]) assert.equal(yieldsToIntent({ type }), true, `${type} yields`);
  for (const key of [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Tab"]) assert.equal(yieldsToIntent({ type: "keydown", key }), true, `the key ${JSON.stringify(key)} yields`);
  for (const key of ["a", "Shift", "Escape", "Enter"]) assert.equal(yieldsToIntent({ type: "keydown", key }), false, `the key ${key} does not scroll: no yield`);
  assert.equal(yieldsToIntent({ type: "focusin", targetIsField: true }), true, "focus into a field yields");
  assert.equal(yieldsToIntent({ type: "focusin", targetIsField: false }), false, "focus on a button does not");
  assert.equal(yieldsToIntent({ type: "mousemove" }), false, "a hover is not intent");
  for (const ev of ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"]) assert.ok((INTENT_EVENTS as readonly string[]).includes(ev), `${ev} is listened to`);
  const at = { headingTop: 73, target: 73, scrollY: 1000, expectedScrollY: 1000, elapsedMs: 100 };
  assert.deepEqual(holdStep(at), { kind: "keep" }, "drift 0: NO write");
  assert.deepEqual(holdStep({ ...at, headingTop: 73.9 }), { kind: "keep" }, "sub-pixel: NO write");
  assert.equal(holdStep({ ...at, headingTop: 74 }).kind, "correct", "a 1 px drift is corrected");
  assert.deepEqual(holdStep({ ...at, elapsedMs: TILE_REVEAL_HOLD_MS }), { kind: "stop" }, "the hard bound: stops at 2500 ms even in place");
  assert.deepEqual(holdStep({ ...at, headingTop: 400, elapsedMs: TILE_REVEAL_HOLD_MS }), { kind: "stop" }, "the hard bound: stops at 2500 ms even with a drift");
  assert.deepEqual(holdStep({ ...at, scrollY: 1001 }), { kind: "stop" }, "a foreign 1 px scroll: yield");
  console.log("ok: the hold yields on wheel / touch / pointer down / scrolling keys / focus into a field (not on other keys / hover); no write at drift 0; hard bound 2500 ms");
}

// 6e. The animation's target from the LIVE layout each frame: a layout that
//     moves mid-animation (the heading's document position +1 px at 150 ms,
//     +1 again at 250 ms) still ends EXACTLY on the final target; the old
//     fixed target (computed once at the start) ends 2 px off (presence).
{
  const targetTop = 69 + TILE_REVEAL_GAP_PX;
  const docAt = (ms: number) => 1500.4 + (ms >= 150 ? 1 : 0) + (ms >= 250 ? 1 : 0);
  const run = (live: boolean) => {
    let y = 0;
    const fixed = liveRevealTarget(0, docAt(0) - 0, targetTop);
    for (let ms = 0; ; ms += 16) {
      const headingTop = docAt(ms) - y;
      const target = live ? liveRevealTarget(y, headingTop, targetTop) : fixed;
      y = revealScrollAt(0, target, ms, TILE_REVEAL_SMOOTH_MS);
      if (ms >= TILE_REVEAL_SMOOTH_MS) break;
    }
    return docAt(TILE_REVEAL_SMOOTH_MS) - y - targetTop; // the heading's offset from its target at the end
  };
  assert.ok(Math.abs(run(true)) < 1, `live target: ends on target (off by ${run(true).toFixed(1)} px)`);
  assert.ok(Math.abs(run(false)) >= 1.5, `presence: a fixed target ends off after the layout moved (${run(false).toFixed(1)} px)`);
  assert.equal(liveRevealTarget(500, 300, 77), 723, "scrollY + headingTop − targetTop");
  assert.equal(liveRevealTarget(0, 20, 77), 0, "never negative");
  console.log(`ok: a layout moving 2 px mid-animation: the live target ends ${run(true).toFixed(1)} px off (the old fixed one ${run(false).toFixed(1)} px)`);
}

// 6f. The last frame comes by the bound even at a slow cadence (45 ms frames,
//     seen at 1280 in headless Chromium: 277 ms then 325 ms).
{
  assert.equal(revealFinalFrame(277, 45, TILE_REVEAL_SMOOTH_MS), true, "277 + 45 > 300: land now");
  assert.equal(revealFinalFrame(250, 16, TILE_REVEAL_SMOOTH_MS), false, "250 + 16 < 300: keep animating");
  assert.equal(revealFinalFrame(300, 16, TILE_REVEAL_SMOOTH_MS), true, "at the bound");
  assert.equal(revealFinalFrame(10, 0, TILE_REVEAL_SMOOTH_MS), false, "the first frame (no interval yet)");
  // A 45 ms cadence: the landing frame's time never exceeds the bound.
  let landed = Number.POSITIVE_INFINITY;
  for (let t = 0, prev = -1; ; prev = t, t += 45) {
    if (revealFinalFrame(t, prev < 0 ? 0 : t - prev, TILE_REVEAL_SMOOTH_MS)) { landed = t; break; }
  }
  assert.ok(landed <= TILE_REVEAL_SMOOTH_MS, `lands at ${landed} ms`);
  console.log(`ok: at a 45 ms frame cadence the reveal lands at ${landed} ms (≤ ${TILE_REVEAL_SMOOTH_MS}), not one frame after the bound`);
}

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
