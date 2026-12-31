// Where an InfoTip's popover goes (pure, no DOM: the unit test feeds it boxes).
// The popover is position: fixed, so the panel's overflow never clips it.
// THE INVARIANT (VP 14/12): an OPEN note always shows at least
// MIN = min(INFO_TIP_MIN_VISIBLE, its natural height) INSIDE the viewport,
// whatever opened it. The rules, in order:
//   1. room below ≥ MIN → BELOW the « i » (the default, every width; for a
//      keyboard / tap open, after rule 2's scroll).
//   2. opened by KEYBOARD (focus) or TAP / CLICK: SCROLL the page (`scrollBy`,
//      an output: the caller scrolls) so the WHOLE note shows below (its
//      natural height, capped so the « i » stays on screen), as far as the
//      page can (`scrollRoom`); then BELOW when that leaves ≥ MIN below.
//   3. opened by HOVER: never scroll; less than MIN below → FLIP UP.
//   4. END OF PAGE (the scroll cannot give the room): FLIP UP, last resort.
//   5. BOTH sides under MIN (a very short viewport): the LARGER side, its
//      max-height that side's room (> 0, never floored to 0); the note
//      scrolls inside (overflow-y: auto).
// Re-placing an open note (the page scrolled, the window resized) passes
// scrollRoom 0: only the open scrolls, never a later re-place (it would fight
// the user's own scroll).
// Along the line, it starts at the button, then is clamped inside the
// viewport with a gutter (390 px phones: never off-screen); its width never
// exceeds the viewport minus both gutters.
// Coordinates are viewport x / y (getBoundingClientRect); vox is LTR only
// (fr, en), so x is the inline start.

export type Box = { x: number; y: number; width: number; height: number };
/** How the note opened (info-tip-state.ts): only focus and click may scroll the page. */
export type InfoTipSource = "hover" | "focus" | "click";
export type InfoTipSide = "below" | "above";
export type Placement = {
  x: number;
  /** The note's top, in the viewport AFTER the scroll (`scrollBy`) is applied. */
  y: number;
  maxWidth: number;
  maxHeight: number;
  side: InfoTipSide;
  /** Pixels the caller scrolls the page down BEFORE showing the note (0: no scroll). */
  scrollBy: number;
};
export type PlaceOptions = {
  source: InfoTipSource;
  /** How far the page can still scroll down (0: the end of the page, or a re-place that must not scroll). */
  scrollRoom: number;
  gutter?: number;
  /** The highest the « i » may be scrolled to (below a sticky top bar); the gutter when less or absent. */
  top?: number;
};

/** The viewport gutter (vox's 16 px side margin at 390). */
export const INFO_TIP_GUTTER = 16;
/** The gap between the button and the popover. */
export const INFO_TIP_GAP = 6;
/** The least an open note shows inside the viewport (or its whole natural height when shorter). */
export const INFO_TIP_MIN_VISIBLE = 160;

/** MIN for a note of natural height `h`. */
export const infoTipMin = (h: number) => Math.min(INFO_TIP_MIN_VISIBLE, h);

export function placeInfoTip(anchor: Box, pop: { width: number; height: number }, viewport: { width: number; height: number }, opts: PlaceOptions): Placement {
  const gutter = opts.gutter ?? INFO_TIP_GUTTER;
  const top = Math.max(gutter, opts.top ?? 0);
  const maxWidth = Math.max(0, viewport.width - 2 * gutter);
  const width = Math.min(pop.width, maxWidth);
  // Along the line: start on the button, then clamped into [gutter, vw - gutter - width].
  const x = Math.min(Math.max(anchor.x, gutter), Math.max(gutter, viewport.width - gutter - width));
  const min = infoTipMin(pop.height);

  const roomBelow = (top: number) => viewport.height - (top + anchor.height + INFO_TIP_GAP) - gutter;
  const roomAbove = anchor.y - INFO_TIP_GAP - gutter;
  const below = (scrollBy: number): Placement => {
    const y = anchor.y - scrollBy + anchor.height + INFO_TIP_GAP;
    return { x, y, maxWidth, maxHeight: roomBelow(anchor.y - scrollBy), side: "below", scrollBy };
  };
  const above = (): Placement => {
    const maxHeight = roomAbove;
    // The note's bottom sits a gap above the « i »: its shown height is its natural one, capped.
    return { x, y: anchor.y - INFO_TIP_GAP - Math.min(pop.height, maxHeight), maxWidth, maxHeight, side: "above", scrollBy: 0 };
  };

  // 2. Keyboard / tap (VP 14/12, second decision): scroll to show the WHOLE note when the page can.
  // The target room below = its natural height, capped so the « i » stays on screen (its top at
  // `top` at least); MIN stays the floor when the page cannot scroll that far.
  if (opts.source !== "hover") {
    const target = Math.min(pop.height, viewport.height - top - anchor.height - INFO_TIP_GAP - gutter);
    const need = Math.max(0, Math.ceil(target - roomBelow(anchor.y)));
    const canScroll = Math.min(Math.max(0, opts.scrollRoom), Math.max(0, anchor.y - top));
    const scroll = Math.min(need, canScroll);
    if (roomBelow(anchor.y - scroll) >= min) return below(scroll);
  }
  // 1. Room below (hover; a keyboard / tap open that reached here has less than MIN even after scrolling).
  if (roomBelow(anchor.y) >= min) return below(0);
  // 3 + 4. Hover, or the end of the page: flip up.
  if (roomAbove >= min) return above();
  // 5. Both sides short: the larger one, the note scrolls inside.
  return roomAbove > roomBelow(anchor.y) ? above() : below(0);
}

/** The height of a placed note visible inside the viewport (its box clipped to [0, viewport height]). */
export function infoTipVisible(p: Placement, popHeight: number, viewportHeight: number): number {
  const shown = Math.min(popHeight, Math.max(0, p.maxHeight));
  return Math.max(0, Math.min(p.y + shown, viewportHeight) - Math.max(p.y, 0));
}
