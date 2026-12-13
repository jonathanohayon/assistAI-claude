// What one open InfoTip does on an Escape keydown (pure of React: the unit
// test drives it with two tips and a fake focus). EVERY open note closes, but
// only the tip that HOLDS focus (the active element is inside its root: the
// « i » or a link in its note) puts focus back on its « i », in the same
// frame the note closes. A tip opened by hover while focus is elsewhere never
// moves focus: before 14/12 it did, and with two notes open (one by keyboard
// focus, one by hover) Escape yanked focus to the hovered « i »; the focused
// tip then read focus-out + focus-in and REOPENED.

/** The parts of one InfoTip the Escape needs (DOM nodes in the component, fakes in the test). */
export type InfoTipEscapeTarget = {
  root: { contains(node: unknown): boolean } | null;
  button: { focus(): void } | null;
  /** Closes the note (the state machine's "escape"). */
  close(): void;
};

export function infoTipEscape(tip: InfoTipEscapeTarget, activeElement: unknown): void {
  // Read BEFORE closing: the close cannot move focus, but read first all the same.
  const holds = !!activeElement && !!tip.root?.contains(activeElement);
  tip.close();
  // Back on the « i »: it is inside the root, so no "focus-in" is sent (no reopen).
  if (holds) tip.button?.focus();
}
