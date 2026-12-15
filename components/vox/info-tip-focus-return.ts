// Two InfoTip rules about events the tip CAUSES or the page fakes (pure of React: the unit test
// drives them with fake buttons and fake pointer events).
//
// 1. The close path suppresses its OWN focus-open (VP 15/12, WebKit). « Fermer » (and Escape) close
//    the note and put focus back on the « i ». The « i » opens its note on focus, and on Safari a
//    tapped / clicked button never takes focus, so when « Fermer » is pressed focus is on <body>: the
//    focus() back on the « i » ENTERS the tip from outside, reads as a keyboard focus-in and the
//    note opened again (a note you cannot close on an iPhone). The close path raises a flag around
//    its own focus() call (focus events are dispatched synchronously inside focus()), and the focus
//    handler ignores a focus-in while it is raised. Nothing depends on :focus-visible or an engine
//    heuristic; the flag is lowered in `finally`, so a later genuine Tab onto the « i » still opens
//    the note (#658: a keyboard focus is never left without its note).
//
// 2. (The hover rule, a pointermove that is a REAL move, lives in info-tip-pointer.ts.)

/** The tip's own focus-return flag (a ref's object in the component). */
export type InfoTipFocusGuard = { returning: boolean };

/** Focus back on the « i » WITHOUT the focus-in this causes opening the note again. */
export function infoTipReturnFocus(guard: InfoTipFocusGuard, button: { focus(): void } | null): void {
  guard.returning = true;
  try {
    button?.focus();
  } finally {
    guard.returning = false;
  }
}

/** Does this focus entering the tip open it? Only when it comes from outside AND is not the close path's own return. */
export function infoTipFocusOpens(guard: InfoTipFocusGuard, fromOutside: boolean): boolean {
  return fromOutside && !guard.returning;
}
