/**
 * Opening a settings tile brings its panel's HEADING just under the sticky
 * page header, at the same place on every open (config-form.tsx).
 *
 * Why this exists (09/12, the off-heading open): the panel was scrolled by
 * TWO writers in a race. A ?tile= open set the tile and, one animation frame
 * later, scrolled the tile GRID to the top; the panel's own effect scrolled
 * the PANEL to the top in the commit that mounted it. Which one ran last
 * depended on React's scheduling against that frame, so the same open landed
 * at one of two places ~700 px apart (the grid's height), both with the
 * panel's heading off-screen or at the bottom edge. Now there is ONE writer:
 * a layout effect, after the commit that mounts the panel, before paint, so
 * the scroll is computed against the committed layout and nothing else
 * scrolls for that open.
 *
 * Pure: no DOM, no React. The page reads the measures and applies the plan.
 */

/** The heading sits this far below the sticky header's bottom edge. */
export const TILE_REVEAL_GAP_PX = 8;

/** The sticky page headers (dashboard + admin tenant view) carry this attribute. */
export const STICKY_HEADER_ATTR = "data-sticky-header";

/** The panel's heading bar carries this attribute (the reveal's anchor). */
export const TILE_HEADING_ATTR = "data-tile-heading";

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
  /** Where the heading's top lands, in viewport px. */
  targetTop: number;
  /** The window scroll position that puts it there. */
  scrollTo: number;
  /**
   * The wrapper's min-height, in px: enough room below the heading for the
   * page to scroll that far even when the panel is short (a short panel near
   * the page bottom would otherwise stop lower, wherever the page ends).
   */
  wrapperMinHeight: number;
};

/**
 * The scroll that puts the heading `TILE_REVEAL_GAP_PX` below the sticky
 * header, and the room the page needs below the heading for it.
 */
export function planTileReveal(m: RevealMeasures): RevealPlan {
  const targetTop = Math.max(0, m.headerBottom ?? 0) + TILE_REVEAL_GAP_PX;
  const headingTop = m.wrapperTop + m.headingOffset;
  const scrollTo = Math.max(0, Math.round(m.scrollY + headingTop - targetTop));
  // The page can scroll until its end meets the viewport's bottom: the heading
  // reaches targetTop only if (heading → page end) >= viewport − targetTop.
  const needBelowHeading = m.viewportHeight - targetTop;
  const pageEndBelowWrapper = m.scrollHeight - (m.scrollY + m.wrapperBottom);
  const wrapperMinHeight = Math.max(0, Math.ceil(needBelowHeading - pageEndBelowWrapper + m.headingOffset));
  return { targetTop, scrollTo, wrapperMinHeight };
}

/** Instant under prefers-reduced-motion: reduce (never animated), smooth otherwise. */
export function revealBehavior(reduceMotion: boolean): ScrollBehavior {
  return reduceMotion ? "instant" : "smooth";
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
