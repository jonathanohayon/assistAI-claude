/**
 * Opening a settings tile brings its panel's HEADING just under the sticky
 * page header, at the same place on every open (config-form.tsx).
 *
 * Why (09/12, the off-heading open): a ?tile= open had TWO scroll writers.
 * The deep-link effect set the tile and, one animation frame later, scrolled
 * the tile GRID to the top; the panel's own effect scrolled the PANEL to the
 * top in the commit that mounted it (only when off-screen). Their order
 * depends on React's scheduling against that frame (read from the code; the
 * browser suite 91-tile-open measures it). Now there is ONE writer: a layout
 * effect, after the commit that mounts the panel and before paint, so the
 * target is computed against the committed layout and nothing else scrolls
 * for that open. A heading already in place is not moved at all; under normal
 * motion the scroll is animated over at most TILE_REVEAL_SMOOTH_MS (the
 * browser's own smooth scroll has no bounded duration), instant under
 * prefers-reduced-motion: reduce.
 *
 * Pure: no DOM, no React. The page reads the measures and applies the plan.
 */

/** The heading lands this far below the sticky header's bottom edge. */
export const TILE_REVEAL_GAP_PX = 8;

/** A heading whose top is within [header bottom, header bottom + band] is in place: no scroll. */
export const TILE_REVEAL_BAND_PX = 24;

/** The smooth reveal's fixed duration (normal motion), in ms. */
export const TILE_REVEAL_SMOOTH_MS = 300;

/** The sticky page headers (dashboard + admin tenant view) carry this attribute. */
export const STICKY_HEADER_ATTR = "data-sticky-header";

/** The panel's heading bar carries this attribute (the reveal's anchor). */
export const TILE_HEADING_ATTR = "data-tile-heading";

/** The open panel carries its tile's id in this attribute. */
export const TILE_PANEL_ATTR = "data-tile-panel";

export type RevealMeasures = {
  /**
   * The heading's LAYOUT offset in the panel room wrapper (offsetTop, the
   * wrapper being its offsetParent). Not its rect: the panel's fade-up
   * animation translates it while it plays, which a rect would include.
   */
  headingOffset: number;
  /** The panel room wrapper's getBoundingClientRect().top (never transformed). */
  wrapperTop: number;
  /** The panel room wrapper's getBoundingClientRect().bottom. */
  wrapperBottom: number;
  /** window.scrollY. */
  scrollY: number;
  /** document.documentElement.scrollHeight. */
  scrollHeight: number;
  /** window.innerHeight. */
  viewportHeight: number;
  /** The sticky header's getBoundingClientRect().bottom; null if the page has none. */
  headerBottom: number | null;
};

export type RevealPlan = {
  /** false: the heading is already in place, the page does not move. */
  scroll: boolean;
  /** Where the heading's top lands, in viewport px. */
  targetTop: number;
  /** The window scroll position that puts it there. */
  scrollTo: number;
  /**
   * The wrapper's min-height, in px: enough room below the heading for the
   * page to scroll that far even when the panel is short (a short panel near
   * the page end would otherwise stop lower, wherever the page ends).
   */
  wrapperMinHeight: number;
};

/**
 * The scroll that puts the heading `TILE_REVEAL_GAP_PX` below the sticky
 * header, and the room the page needs below the heading for it; no scroll
 * when the heading is already in the band.
 */
export function planTileReveal(m: RevealMeasures): RevealPlan {
  const header = Math.max(0, m.headerBottom ?? 0);
  const targetTop = header + TILE_REVEAL_GAP_PX;
  const headingTop = m.wrapperTop + m.headingOffset;
  const inPlace = headingTop >= header && headingTop <= header + TILE_REVEAL_BAND_PX;
  const scrollTo = inPlace ? Math.round(m.scrollY) : Math.max(0, Math.round(m.scrollY + headingTop - targetTop));
  // The page can scroll until its end meets the viewport's bottom: the heading
  // reaches targetTop only if (heading → page end) >= viewport − targetTop.
  const needBelowHeading = m.viewportHeight - targetTop;
  const pageEndBelowWrapper = m.scrollHeight - (m.scrollY + m.wrapperBottom);
  const wrapperMinHeight = inPlace ? 0 : Math.max(0, Math.ceil(needBelowHeading - pageEndBelowWrapper + m.headingOffset));
  return { scroll: !inPlace, targetTop, scrollTo, wrapperMinHeight };
}

/** 0 (instant) under prefers-reduced-motion: reduce, else the bounded smooth duration. */
export function revealDurationMs(reduceMotion: boolean): number {
  return reduceMotion ? 0 : TILE_REVEAL_SMOOTH_MS;
}

/**
 * Whether this animation frame must be the LAST (land exactly on the target):
 * its time is past the duration, or the NEXT frame (one more frame interval
 * `dtMs`, measured) would be. A slow frame cadence (~45 ms seen at 1280 in
 * headless Chromium) then still ends by the bound instead of one frame after.
 */
export function revealFinalFrame(elapsedMs: number, dtMs: number, durationMs: number): boolean {
  return elapsedMs >= durationMs || (dtMs > 0 && elapsedMs + dtMs > durationMs);
}

/**
 * The animation's target recomputed on EACH frame from the live layout (the
 * scroll that puts the heading at targetTop now): a layout that moves during
 * the 300 ms still ends exactly on target.
 * Invariant under the animation's own scrolling (scrollY + headingTop is the
 * heading's document position).
 */
export function liveRevealTarget(scrollY: number, headingTop: number, targetTop: number): number {
  return Math.max(0, Math.round(scrollY + headingTop - targetTop));
}

/**
 * The smooth reveal's scroll position `elapsedMs` into it (ease-out cubic):
 * `from` at 0, exactly `to` from `durationMs` on (so it ends in bounded time).
 */
export function revealScrollAt(from: number, to: number, elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0 || elapsedMs >= durationMs) return to;
  const t = Math.max(0, elapsedMs) / durationMs;
  return Math.round(from + (to - from) * (1 - (1 - t) ** 3));
}

/**
 * A ?tile= LINK's open (a cold load: e-mails, alerts, the setup checklist)
 * keeps its heading on target while the page settles (#693, 17/12).
 *
 * Why: on a cold load the reveal's one write is computed in the commit that
 * mounts the panel, but on a loaded machine the layout ABOVE the heading was
 * still 111 px taller then (he 390; 183 px in the fr voice sighting) than once
 * settled: the write went to 1465 where the settled page needs 1354, and no
 * other writer scrolled. Chromium's scroll anchoring does not absorb that
 * shrink for every panel: business / notifs / voice keep the whole offset
 * (heading -40.6 px, above the header), persona half of it (46.4 px), tools /
 * channels none. A planted 111 px shrink above the grid one frame after the
 * write reproduces those exact numbers (suite 91).
 *
 * So, after its landing, a link open watches the heading every frame and
 * re-aims (an instant write, only on a drift over TILE_REVEAL_HOLD_TOLERANCE_PX)
 * until the heading has held its place for TILE_REVEAL_HOLD_STILL_MS, at most
 * TILE_REVEAL_HOLD_MAX_MS. It re-aims only for a LAYOUT move (the heading's
 * document position changed): a scroll of the page itself (the user, the
 * browser bringing a focused control into view, a test driver) stops it for
 * good, like the user's first sign of intent. It runs under reduced motion
 * too: its writes are instant (nothing animates), they only put back the
 * place the link asked for, and without them the heading stays hidden under
 * the header. Scroll writers and bounds: scripts/tests/tile-reveal-scroll-writers.test.ts.
 * A click open (a settled page) keeps its single write and nothing after it.
 */
export const TILE_REVEAL_HOLD_STILL_MS = 400;

/** The hold's hard bound after the landing, whatever happens (ms). */
export const TILE_REVEAL_HOLD_MAX_MS = 2500;

/** A drift up to this (px) is rounding: never corrected (no ping-pong between two sub-pixel positions). */
export const TILE_REVEAL_HOLD_TOLERANCE_PX = 1;

export type HoldMeasures = {
  /** performance.now() of this frame. */
  nowMs: number;
  /** When the hold started (the landing). */
  startMs: number;
  /** Since when the heading has been on target (reset by every correction). */
  stillSinceMs: number;
  /** The heading's top now (viewport px, from layout). */
  headingTop: number;
  /** Where it belongs (the plan's targetTop). */
  targetTop: number;
  /** window.scrollY now. */
  scrollY: number;
  /** window.scrollY at the previous frame (after this hold's own write, if any). */
  prevScrollY: number;
  /** The heading's document position (headingTop + scrollY) at the previous frame. */
  prevDocTop: number;
  /** The last scroll position written for this open (the reveal's, then each correction's). */
  lastScrollTo: number;
};

export type HoldStep =
  | { kind: "stop" }
  | { kind: "wait"; stillSinceMs: number }
  | { kind: "correct"; scrollTo: number; stillSinceMs: number };

/**
 * One frame of a link open's hold: stop at the hard bound, on a scroll of the
 * page that moved nothing in it, or once the heading held its place
 * TILE_REVEAL_HOLD_STILL_MS; re-aim on a drift. A target already written (the
 * page could not get there, e.g. clamped by its end) is never written again:
 * no write on every frame.
 */
export function holdStep(m: HoldMeasures): HoldStep {
  if (m.nowMs - m.startMs >= TILE_REVEAL_HOLD_MAX_MS) return { kind: "stop" };
  // Someone else scrolled the page and its layout did not move: never fight it.
  // (The browser's scroll anchoring answering a layout move changes both.)
  const scrolled = Math.abs(m.scrollY - m.prevScrollY) > 0.5;
  const layoutMoved = Math.abs(m.headingTop + m.scrollY - m.prevDocTop) > 0.5;
  if (scrolled && !layoutMoved) return { kind: "stop" };
  const scrollTo = liveRevealTarget(m.scrollY, m.headingTop, m.targetTop);
  if (Math.abs(m.headingTop - m.targetTop) > TILE_REVEAL_HOLD_TOLERANCE_PX && scrollTo !== m.lastScrollTo) {
    return { kind: "correct", scrollTo, stillSinceMs: m.nowMs };
  }
  if (m.nowMs - m.stillSinceMs >= TILE_REVEAL_HOLD_STILL_MS) return { kind: "stop" };
  return { kind: "wait", stillSinceMs: m.stillSinceMs };
}

/** The keys that scroll a page (or move focus, which scrolls to it). */
export const SCROLL_KEYS: ReadonlySet<string> = new Set([" ", "Spacebar", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Tab"]);

/** The events the smooth reveal listens to while it runs (on window, capture), each a possible sign of intent. */
export const INTENT_EVENTS = ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"] as const;

/**
 * Whether an event is a sign of the user's intent, on which the smooth reveal
 * stops for good: a wheel, a touch, a pointer down anywhere (the scrollbar too), a
 * scrolling key, focus moving into a field.
 */
export function yieldsToIntent(e: { type: string; key?: string; targetIsField?: boolean }): boolean {
  switch (e.type) {
    case "wheel":
    case "touchstart":
    case "touchmove":
    case "pointerdown":
      return true;
    case "keydown":
      return e.key !== undefined && SCROLL_KEYS.has(e.key);
    case "focusin":
      return e.targetIsField === true;
    default:
      return false;
  }
}

/**
 * Whether an open request reveals the panel now: only an explicit open (a
 * tile click or a ?tile= link) not revealed yet (`lastRevealedSeq`), whose
 * tile is the one now open. A closed panel, a request already served, or a
 * tile opened by a refused save (its field is brought into view instead) is
 * never scrolled by the reveal.
 */
export function shouldReveal(request: { seq: number; tile: string } | null, activeTile: string | null, lastRevealedSeq: number): boolean {
  return request !== null && request.seq > lastRevealedSeq && activeTile !== null && request.tile === activeTile;
}
