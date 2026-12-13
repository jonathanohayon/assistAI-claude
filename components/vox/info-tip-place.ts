// Where an InfoTip's popover goes (pure, no DOM: the unit test feeds it boxes).
// The popover is position: fixed, so the panel's overflow never clips it.
// Rules (VP, 13/12 captures): ALWAYS below the « i », at every width; it
// never flips above (at 390 an upward note covered the step title and the
// very label it explains). Along the line, it starts at the button, then is
// clamped inside the viewport with a gutter (390 px phones: never off-screen);
// its width never exceeds the viewport minus both gutters; its HEIGHT never
// exceeds the viewport's bottom minus its top minus the gutter (the note
// scrolls inside, overflow-y: auto, on short screens).
// Coordinates are viewport x / y (getBoundingClientRect); vox is LTR only
// (fr, en), so x is the inline start.

export type Box = { x: number; y: number; width: number; height: number };
export type Placement = { x: number; y: number; maxWidth: number; maxHeight: number };

/** The viewport gutter (vox's 16 px side margin at 390). */
export const INFO_TIP_GUTTER = 16;
/** The gap between the button and the popover. */
export const INFO_TIP_GAP = 6;

export function placeInfoTip(anchor: Box, pop: { width: number; height: number }, viewport: { width: number; height: number }, gutter = INFO_TIP_GUTTER): Placement {
  const maxWidth = Math.max(0, viewport.width - 2 * gutter);
  const width = Math.min(pop.width, maxWidth);
  // Along the line: start on the button, then clamped into [gutter, vw - gutter - width].
  const x = Math.min(Math.max(anchor.x, gutter), Math.max(gutter, viewport.width - gutter - width));
  // Below the button, always.
  const y = anchor.y + anchor.height + INFO_TIP_GAP;
  const maxHeight = Math.max(0, viewport.height - y - gutter);
  return { x, y, maxWidth, maxHeight };
}
