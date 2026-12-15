"use client";

// useModalDialog: the keyboard + focus half of a modal dialog that is NOT a
// native <dialog> (a portalled, animated <div role="dialog" aria-modal>):
//   - on open, focus moves INTO the dialog: the first field, else the dialog
//     itself (give it tabIndex={-1}); a field that already took focus (an
//     autoFocus input) keeps it;
//   - Escape calls onClose (pass the same close path as the X);
//   - Tab / Shift+Tab are trapped inside (lib/modal-keys.ts), and focus that
//     leaves anyway (a click outside that focuses something) is brought back;
//   - on close, focus RETURNS to the element that had it before the dialog
//     opened (its trigger), unless something else already took it;
//   - while open, the page BEHIND is inert (lib/modal-inert.ts): out of Tab's
//     and a screen reader's reach; restored exactly on close.
//   - STACKED: a dialog opened from inside another (the campaign analytics
//     over the campaigns workspace) makes the lower one inert with the rest of
//     the page; an inert dialog's keys and focus guard stand down, so only the
//     top dialog traps, and on close focus goes back to its trigger inside
//     the lower dialog.
// The trigger is remembered from `focusin` (and a pointer's press: Safari
// does not focus a clicked button) on the whole document, by ONE listener set
// installed when this module loads in the browser, not read on open: by the
// time an effect runs, an autoFocus field inside the dialog has already taken
// focus, and a dialog that is MOUNTED on open (the billing payment dialog)
// was not listening when its trigger was pressed. Events from inside an
// [aria-modal="true"] element are never taken for a trigger.
import { useEffect, useRef, type RefObject } from "react";

import { inertOutside, insideInert, modalLayer } from "./modal-inert";
import { MODAL_FIRST_FIELD, MODAL_FOCUSABLE, modalKeyAction } from "./modal-keys";

function focusables(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

function focusInto(dialog: HTMLElement) {
  const field = [...dialog.querySelectorAll<HTMLElement>(MODAL_FIRST_FIELD)].find((el) => el.getClientRects().length > 0);
  (field ?? dialog).focus();
}

// The last element focused (or the control pressed) outside any modal: the
// next dialog's trigger. Module-wide, installed once in the browser.
let lastOutside: HTMLElement | null = null;
function trackTriggers() {
  if (typeof document === "undefined") return;
  const remember = (el: EventTarget | null) => {
    if (el instanceof HTMLElement && !el.closest('[aria-modal="true"]')) lastOutside = el;
  };
  document.addEventListener("focusin", (e) => remember(e.target));
  // Safari does not focus a button or a link on click, so its opener never fires focusin and focus
  // came back to the previous field instead (proven on WebKit 15/12): the pressed control counts.
  document.addEventListener(
    "pointerdown",
    (e) => remember(e.target instanceof Element ? e.target.closest<HTMLElement>('button, a[href], [role="button"]') : null),
    true,
  );
}
trackTriggers();

/**
 * @param initialFocusRef where focus goes on open when no field inside already
 *   has it (e.g. the only button of a notice); default: the first field, else
 *   the dialog itself.
 */
export function useModalDialog(
  open: boolean,
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    // Where focus goes back on close: what had focus when the dialog opened, if it's a real element
    // outside THIS dialog (an autoFocus field focused during hydration, BEFORE this module's listener
    // existed: the sign-in notice; a trigger inside a LOWER, stacked dialog); else the remembered
    // opener (Safari's pressed, never-focused button).
    const atOpen = document.activeElement;
    const dialog = dialogRef.current;
    const returnTo = atOpen instanceof HTMLElement && atOpen !== document.body && !(dialog?.contains(atOpen) ?? true) ? atOpen : lastOutside;
    // The page behind leaves Tab's and the accessibility tree's reach, BEFORE focus moves in: a lower
    // dialog's focus guard (stacked) is already inert, so it does not pull focus back into itself.
    const restoreBackground = dialog
      ? inertOutside(modalLayer(dialog, (n) => getComputedStyle(n).position === "fixed", document.body), document.body)
      : () => {};
    if (dialog && !dialog.contains(document.activeElement)) {
      const first = initialFocusRef?.current;
      if (first && dialog.contains(first)) first.focus();
      else focusInto(dialog);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      const d = dialogRef.current;
      // Under a stacked dialog (inert): the top one owns the keys.
      if (!d || e.defaultPrevented || e.isComposing || insideInert(d)) return;
      const items = focusables(d);
      const action = modalKeyAction(e.key, e.shiftKey, items.length, items.indexOf(document.activeElement as HTMLElement));
      if (!action) return;
      e.preventDefault();
      if (action.kind === "close") onCloseRef.current();
      else if (action.kind === "focus") items[action.index].focus();
      else d.focus();
    };
    // Focus that got out anyway comes back to the dialog.
    const onFocusIn = (e: FocusEvent) => {
      const d = dialogRef.current;
      if (d && !insideInert(d) && e.target instanceof Node && !d.contains(e.target)) focusInto(d);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      // The background is live again BEFORE focus goes back into it (an inert
      // element cannot take focus).
      restoreBackground();
      // Back to the trigger, unless focus already went somewhere else (a
      // panel the close opened): it is on <body> (the focused control was
      // removed with the dialog) or still inside the dialog.
      const active = document.activeElement;
      const lost = !active || active === document.body || (dialog?.contains(active) ?? false);
      if (lost && returnTo?.isConnected) returnTo.focus();
    };
  }, [open, dialogRef, initialFocusRef]);
}
