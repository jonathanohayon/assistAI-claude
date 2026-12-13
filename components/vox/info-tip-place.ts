// Where an InfoTip's popover goes (pure, no DOM: the unit test feeds it boxes).
// The popover is position: fixed, so the panel's overflow never clips it.
// Rules: below the « i » by default; above when it does not fit below and
// there is more room above; along the line, it starts at the button, then is
// clamped inside the viewport with a gutter (390 px phones: never off-screen);
// its width never exceeds the viewport minus both gutters.
// Coordinates are viewport x / y (getBoundingClientRect); vox is LTR only
// (fr, en), so x is the inline start.

export type Box = { x: number; y: number; width: number; height: number };
export type Placement = { x: number; y: number; maxWidth: number; side: "below" | "above" };

/** The viewport gutter (vox's 16 px side margin at 390). */
export const INFO_TIP_GUTTER = 16;
/** The gap between the button and the popover. */
export const INFO_TIP_GAP = 6;

export function placeInfoTip(anchor: Box, pop: { width: number; height: number }, viewport: { width: number; height: number }, gutter = INFO_TIP_GUTTER): Placement {
  const maxWidth = Math.max(0, viewport.width - 2 * gutter);
  const width = Math.min(pop.width, maxWidth);
  // Along the line: start on the button, then clamped into [gutter, vw - gutter - width].
  const x = Math.min(Math.max(anchor.x, gutter), Math.max(gutter, viewport.width - gutter - width));
  const belowY = anchor.y + anchor.height + INFO_TIP_GAP;
  const spaceBelow = viewport.height - gutter - belowY;
  const spaceAbove = anchor.y - INFO_TIP_GAP - gutter;
  const side: Placement["side"] = pop.height > spaceBelow && spaceAbove > spaceBelow ? "above" : "below";
  const y = side === "below" ? belowY : Math.max(gutter, anchor.y - INFO_TIP_GAP - pop.height);
  return { x, y, maxWidth, side };
}
