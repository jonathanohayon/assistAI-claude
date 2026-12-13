// The InfoTip's open / close rules (pure: the unit test drives every event).
// A real button opens it on HOVER, on FOCUS and on TAP / CLICK: never
// hover-only. A click (or a tap) PINS it open: leaving with the mouse then
// does not close it; a second click closes it. Escape and a press outside
// close it (and unpin). Focus leaving the button + popover closes it unless
// it is pinned.

export type InfoTipState = { open: boolean; pinned: boolean; hovered: boolean; focused: boolean };

export type InfoTipEvent =
  | "hover-in"
  | "hover-out"
  | "focus-in"
  | "focus-out"
  | "click"
  | "escape"
  | "outside";

export const INFO_TIP_CLOSED: InfoTipState = { open: false, pinned: false, hovered: false, focused: false };

export function infoTipNext(s: InfoTipState, e: InfoTipEvent): InfoTipState {
  switch (e) {
    case "hover-in":
      return { ...s, hovered: true, open: true };
    case "hover-out":
      return { ...s, hovered: false, open: s.pinned || s.focused };
    case "focus-in":
      return { ...s, focused: true, open: true };
    case "focus-out":
      return { ...s, focused: false, open: s.pinned || s.hovered };
    case "click":
      // Open and not pinned (opened by hover or focus) → pin; pinned → close.
      return s.open && s.pinned ? { ...s, open: false, pinned: false } : { ...s, open: true, pinned: true };
    case "escape":
    case "outside":
      return { ...s, open: false, pinned: false, hovered: false };
  }
}
