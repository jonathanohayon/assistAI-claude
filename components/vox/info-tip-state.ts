// The InfoTip's open / close rules (pure: the unit test drives every event).
// A real button opens it on HOVER, on FOCUS and on TAP / CLICK: never
// hover-only. A click (or a tap) PINS it open: leaving with the mouse then
// does not close it; a second click closes it. Escape and a press outside
// close it (and unpin). Focus leaving the button + popover closes it unless
// it is pinned.
// A hover-out or a focus-out only ever CLOSES: Escape closes a note that focus still holds
// (focused stays true), and the hover-out timer of a pointerleave caused by that very close (the
// note hiding from under a resting pointer) must not open it again 200 ms later.
// `via` is HOW the note opened (the event that turned it from closed to
// open), a pure input for the placement (info-tip-place.ts: focus and click
// may scroll the page, hover never does); null while closed.

import type { InfoTipSource } from "./info-tip-place";

export type InfoTipState = { open: boolean; pinned: boolean; hovered: boolean; focused: boolean; via: InfoTipSource | null };

export type InfoTipEvent =
  | "hover-in"
  | "hover-out"
  | "focus-in"
  | "focus-out"
  | "click"
  | "escape"
  | "outside";

export const INFO_TIP_CLOSED: InfoTipState = { open: false, pinned: false, hovered: false, focused: false, via: null };

const SOURCE: Partial<Record<InfoTipEvent, InfoTipSource>> = { "hover-in": "hover", "focus-in": "focus", click: "click" };

/** The next state, `via` kept while open, set by the event that opens it, cleared on close. */
export function infoTipNext(s: InfoTipState, e: InfoTipEvent): InfoTipState {
  const n = step(s, e);
  return { ...n, via: !n.open ? null : s.open ? s.via : (SOURCE[e] ?? null) };
}

function step(s: InfoTipState, e: InfoTipEvent): InfoTipState {
  switch (e) {
    case "hover-in":
      return { ...s, hovered: true, open: true };
    case "hover-out":
      return { ...s, hovered: false, open: s.open && (s.pinned || s.focused) };
    case "focus-in":
      return { ...s, focused: true, open: true };
    case "focus-out":
      return { ...s, focused: false, open: s.open && (s.pinned || s.hovered) };
    case "click":
      // Open and not pinned (opened by hover or focus) → pin; pinned → close.
      return s.open && s.pinned ? { ...s, open: false, pinned: false } : { ...s, open: true, pinned: true };
    case "escape":
    case "outside":
      return { ...s, open: false, pinned: false, hovered: false };
  }
}
