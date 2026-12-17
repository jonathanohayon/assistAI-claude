// The tile-open reveal (app/[locale]/dashboard/config/tile-reveal.ts): the
// opened panel's heading lands TILE_REVEAL_GAP_PX under the sticky header,
// whatever the page's scroll before the open, with room for a short panel.
// The browser proof (real layout, fr/he × 390/1280) is the browser suite
// 91-tile-open.
// Run with:  npx tsx scripts/tests/tile-reveal.test.ts
import assert from "node:assert/strict";

import { TILE_REVEAL_BAND_PX, TILE_REVEAL_GAP_PX, TILE_REVEAL_HOLD_MAX_MS, TILE_REVEAL_HOLD_STILL_MS, TILE_REVEAL_HOLD_TOLERANCE_PX, TILE_REVEAL_SMOOTH_MS, INTENT_EVENTS, holdStep, liveRevealTarget, revealFinalFrame, yieldsToIntent, planTileReveal, revealDurationMs, revealScrollAt, shouldReveal, type RevealMeasures } from "../../app/[locale]/dashboard/config/tile-reveal";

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

// 6d. The smooth reveal yields for good on the first sign of intent.
{
  for (const type of ["wheel", "touchstart", "touchmove", "pointerdown"]) assert.equal(yieldsToIntent({ type }), true, `${type} yields`);
  for (const key of [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Tab"]) assert.equal(yieldsToIntent({ type: "keydown", key }), true, `the key ${JSON.stringify(key)} yields`);
  for (const key of ["a", "Shift", "Escape", "Enter"]) assert.equal(yieldsToIntent({ type: "keydown", key }), false, `the key ${key} does not scroll: no yield`);
  assert.equal(yieldsToIntent({ type: "focusin", targetIsField: true }), true, "focus into a field yields");
  assert.equal(yieldsToIntent({ type: "focusin", targetIsField: false }), false, "focus on a button does not");
  assert.equal(yieldsToIntent({ type: "mousemove" }), false, "a hover is not intent");
  for (const ev of ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"]) assert.ok((INTENT_EVENTS as readonly string[]).includes(ev), `${ev} is listened to`);
  console.log("ok: the smooth reveal yields on wheel / touch / pointer down / scrolling keys / focus into a field (not on other keys / hover)");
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

// 9. #693: a ?tile= link's hold. The cold page's layout above the heading
//    settles AFTER the reveal's write (he 390: 111 px taller when measured).
{
  const target = 65 + TILE_REVEAL_GAP_PX;
  // prevDocTop: the heading's document position at the previous frame (on target at scroll 1465).
  const base = { startMs: 0, stillSinceMs: 0, targetTop: target, scrollY: 1465, prevScrollY: 1465, prevDocTop: target + 1465, lastScrollTo: 1465 };
  // On target: waits, then stops once it held TILE_REVEAL_HOLD_STILL_MS.
  assert.deepEqual(holdStep({ ...base, nowMs: 16, headingTop: target }), { kind: "wait", stillSinceMs: 0 });
  assert.deepEqual(holdStep({ ...base, nowMs: TILE_REVEAL_HOLD_STILL_MS, headingTop: target }), { kind: "stop" });
  // Sub-pixel / rounding drift is never written.
  assert.equal(holdStep({ ...base, nowMs: 16, headingTop: target + TILE_REVEAL_HOLD_TOLERANCE_PX }).kind, "wait");
  // A real drift: re-aim from the live layout, and the still clock restarts.
  const drift = holdStep({ ...base, nowMs: 50, headingTop: target - 111 });
  assert.deepEqual(drift, { kind: "correct", scrollTo: 1465 - 111, stillSinceMs: 50 });
  // A target the page could not scroll to (clamped at its end: written, scrollY stayed): not written again every frame.
  assert.equal(holdStep({ ...base, nowMs: 50, headingTop: target + 40, lastScrollTo: liveRevealTarget(1465, target + 40, target) }).kind, "wait");
  // The browser's anchoring answering the shrink (scroll AND layout moved, persona's partial 87 px): re-aimed.
  assert.equal(holdStep({ ...base, nowMs: 50, scrollY: 1465 - 87, headingTop: target - 24 }).kind, "correct");
  // A scroll of the page that moved nothing in it (the user, a focus scroll, a test driver): stop, never fight it.
  assert.deepEqual(holdStep({ ...base, nowMs: 50, scrollY: 1465 + 300, headingTop: target - 300 }), { kind: "stop" });
  // The hard bound, even while drifting.
  assert.deepEqual(holdStep({ ...base, nowMs: TILE_REVEAL_HOLD_MAX_MS, stillSinceMs: TILE_REVEAL_HOLD_MAX_MS - 1, headingTop: target - 111 }), { kind: "stop" });
  console.log(`ok: the hold re-aims a drift over ${TILE_REVEAL_HOLD_TOLERANCE_PX} px, stops after ${TILE_REVEAL_HOLD_STILL_MS} ms still, at most ${TILE_REVEAL_HOLD_MAX_MS} ms`);

  // Presence, modelled on the sightings: the layout above is 111 px taller when the reveal measures and
  // shrinks one frame after its write; no scroll anchoring. The single write (the old behaviour) leaves
  // the heading 111 px too high, above the header (the issue's -40.6 px); the hold puts it back.
  const page: Page = { ...tall, docTop: 1424 };
  const shrink = 111;
  const measured: Page = { ...page, docTop: page.docTop + shrink };
  const plan = planTileReveal(measures(measured, 0));
  const settledTop = (y: number) => page.docTop + page.headingOffset - y;
  const single = settledTop(plan.scrollTo);
  assert.ok(single < page.header, `presence: the single write lands the heading at ${single}px, above the header (${page.header}px)`);
  let y = plan.scrollTo;
  let still = 0;
  let writes = 0;
  for (let t = 16; t < TILE_REVEAL_HOLD_MAX_MS; t += 16) {
    // prevDocTop: the layout at the previous frame (the measured, taller one at the first frame).
    const prevDocTop = t === 16 ? measured.docTop + measured.headingOffset : page.docTop + page.headingOffset;
    const s = holdStep({ nowMs: t, startMs: 0, stillSinceMs: still, headingTop: settledTop(y), targetTop: plan.targetTop, scrollY: y, prevScrollY: y, prevDocTop, lastScrollTo: y });
    if (s.kind === "stop") break;
    if (s.kind === "correct") {
      y = s.scrollTo;
      writes++;
    }
    still = s.stillSinceMs;
  }
  assert.equal(writes, 1, "one correction for one shift");
  assert.equal(settledTop(y), plan.targetTop, "with the hold the heading ends on target");
  console.log(`ok: presence: a ${shrink} px shrink after the write leaves the single write's heading at ${single}px (header ${page.header}); the hold brings it to ${settledTop(y)}px`);
}

// 10. #693 condition 2: the hold yields to the user. Its listeners are the reveal's (INTENT_EVENTS, one stop
//     for the animation and the hold): wheel, touch (start / move), the scrolling keys stop it; a scrollbar
//     drag fires none of them, so holdStep stops on a page scroll its layout did not cause.
{
  for (const type of ["wheel", "touchstart", "touchmove"] as const) {
    assert.ok((INTENT_EVENTS as readonly string[]).includes(type), `the hold listens to ${type}`);
    assert.equal(yieldsToIntent({ type }), true, `${type} stops the hold`);
  }
  assert.ok((INTENT_EVENTS as readonly string[]).includes("keydown"), "the hold listens to keydown");
  for (const key of [" ", "PageDown", "PageUp", "ArrowDown", "ArrowUp", "End", "Home"]) assert.equal(yieldsToIntent({ type: "keydown", key }), true, `the key ${JSON.stringify(key)} stops the hold`);
  // A scrollbar drag, frame by frame: the page scrolls 40 px per frame, its layout does not move → stop at the
  // first such frame; a layout shrink that comes after is never corrected (the user has taken over).
  const target = 69;
  let y = 1354;
  let docTop = target + y; // the heading's document position, on target
  const frames: string[] = [];
  let still = 0;
  let stopped = false;
  for (let t = 16; t <= 160 && !stopped; t += 16) {
    const prevScrollY = y;
    const prevDocTop = docTop;
    if (t === 32) y += 40; // the drag
    if (t === 64) docTop -= 111; // a later shrink
    const s = holdStep({ nowMs: t, startMs: 0, stillSinceMs: still, headingTop: docTop - y, targetTop: target, scrollY: y, prevScrollY, prevDocTop, lastScrollTo: 1354 });
    frames.push(s.kind);
    if (s.kind === "stop") stopped = true;
    else if (s.kind === "correct") y = s.scrollTo;
    else still = s.stillSinceMs;
  }
  assert.deepEqual(frames, ["wait", "stop"], "a scrollbar drag (no input event) stops the hold at its first frame; nothing is corrected after");
  console.log("ok: the hold stops on wheel, touchstart / touchmove, Space / PageDown / PageUp / arrows / End / Home, and on a bare page scroll (a scrollbar drag)");
}

console.log("ALL TILE-REVEAL TESTS PASSED");
