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
 * the 300 ms still ends exactly on target, leaving the hold nothing to fix.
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
 * After the reveal, the heading is HELD where it landed against layout shifts
 * above it (a cold load via ?tile= is still mounting: data, fonts, banners).
 * HARD BOUND: TILE_REVEAL_HOLD_MS after the reveal started, whatever happens.
 * It yields for good on the first sign of intent (yieldsToIntent) or any
 * scroll it did not write; its corrections are instant, and only for a drift.
 * Chromium also has native scroll anchoring; Safari / iOS has none, so the
 * hold is what keeps the heading in place there.
 */
export const TILE_REVEAL_HOLD_MS = 2500;

/** The keys that scroll a page (or move focus, which scrolls to it). */
export const SCROLL_KEYS: ReadonlySet<string> = new Set([" ", "Spacebar", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", "Tab"]);

/** The events the reveal listens to (on window, capture), each a possible sign of intent. */
export const INTENT_EVENTS = ["wheel", "touchstart", "touchmove", "pointerdown", "keydown", "focusin"] as const;

/**
 * Whether an event is a sign of the user's intent, on which the reveal stops
 * for good: a wheel, a touch, a pointer down anywhere (the scrollbar too), a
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

/** The top the hold keeps: where it landed when that is in the band, else the plan's target (a page still too short then). */
export function holdTarget(landedTop: number, headerBottom: number | null, targetTop: number): number {
  const header = Math.max(0, headerBottom ?? 0);
  return landedTop >= header && landedTop <= header + TILE_REVEAL_BAND_PX ? landedTop : targetTop;
}

export type HoldStep = { kind: "stop" } | { kind: "keep" } | { kind: "correct"; scrollTo: number };

/**
 * One frame of the hold: stop once TILE_REVEAL_HOLD_MS have passed since the
 * reveal started, or when the page was scrolled by someone else (scrollY is
 * not what the reveal last left); keep (NO write) when the heading has not
 * drifted from its target by a whole pixel (sub-pixel layout rounding is not
 * a drift: correcting it ping-pongs the integer scroll); else scroll by it.
 */
export function holdStep(m: { headingTop: number; target: number; scrollY: number; expectedScrollY: number; elapsedMs: number }): HoldStep {
  if (m.elapsedMs >= TILE_REVEAL_HOLD_MS) return { kind: "stop" };
  if (Math.abs(m.scrollY - m.expectedScrollY) > 0.5) return { kind: "stop" };
  const shift = m.headingTop - m.target;
  if (Math.abs(shift) < 1) return { kind: "keep" };
  return { kind: "correct", scrollTo: Math.max(0, Math.round(m.scrollY + shift)) };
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
