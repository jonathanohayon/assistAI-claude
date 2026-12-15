// InfoTip: is this pointermove a REAL move of the pointer? (pure: the unit drives it with fake points)
//
// A hover opens only after the pointer really moved inside the tip (VP 13/12 + 15/12). When the page
// scrolls under a resting pointer, browsers fire pointerenter with no move, and WebKit (desktop
// Safari) then ALSO fires a pointermove: the pointer did not move, so that move carries the SAME
// client position as the pointermove before it (V4; inferred from suite 93's WebKit record, not traced).
//
// The rule: a pointermove is real when its client position differs from the PREVIOUS pointermove the
// document saw (anywhere, not only inside the tip). The log is fed by one window CAPTURE listener, so
// it has already taken the current event when the tip's handler reads it: hence `prev` / `cur`.
// pointermove only: pointerover / pointerenter of a real move into the tip sit at the new spot.
//
// NOT the position where the pointer entered the tip (the first V4 fix, reverted out of #720): a
// real move INTO the tip lands pointerenter and pointermove at the same spot (Chromium, Playwright's
// one-step hover), so "a move away from the entry spot" never opened on a real hover.

/** A pointer position (client coordinates: a scroll does not change them). */
export type InfoTipPoint = { x: number; y: number };

/** The last two pointer positions the document saw (`cur` = the event being dispatched). */
export type InfoTipPointerLog = { prev: InfoTipPoint | null; cur: InfoTipPoint | null };

export const infoTipPointerLog = (): InfoTipPointerLog => ({ prev: null, cur: null });

/** The window capture listener's step: the document saw a pointer event at `at`. */
export function infoTipLogPointer(log: InfoTipPointerLog, at: InfoTipPoint): void {
  log.prev = log.cur;
  log.cur = at;
}

/**
 * Is the pointermove at `at` (already logged) a real move? Yes when nothing was seen before it (the
 * first event of the page: a move is a move) or when it sits elsewhere than the event before it.
 */
export function infoTipRealMove(log: InfoTipPointerLog, at: InfoTipPoint): boolean {
  return !log.prev || log.prev.x !== at.x || log.prev.y !== at.y;
}
