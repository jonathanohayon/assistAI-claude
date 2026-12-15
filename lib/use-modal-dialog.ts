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
//     opened (its trigger), unless something else already took it.
// The trigger is remembered from `focusin` while the dialog is closed, not
// read on open: by the time an effect runs, an autoFocus field inside the
// dialog has already taken focus. Events from inside an [aria-modal="true"]
// element are never taken for a trigger.
import { useEffect, useRef, type RefObject } from "react";

import { MODAL_FIRST_FIELD, MODAL_FOCUSABLE, modalKeyAction } from "./modal-keys";

function focusables(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(MODAL_FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
}

function focusInto(dialog: HTMLElement) {
  const field = [...dialog.querySelectorAll<HTMLElement>(MODAL_FIRST_FIELD)].find((el) => el.getClientRects().length > 0);
  (field ?? dialog).focus();
}

export function useModalDialog(open: boolean, dialogRef: RefObject<HTMLElement | null>, onClose: () => void): void {
  const trigger = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // While closed: remember the last element focused outside any modal, AND the control a pointer
  // pressed: Safari does not focus a button or a link on click, so its opener never fires focusin
  // and focus came back to the previous field instead (proven on WebKit 15/12).
  useEffect(() => {
    if (open) return;
    const remember = (el: EventTarget | null) => {
      if (el instanceof HTMLElement && !el.closest('[aria-modal="true"]')) trigger.current = el;
    };
    const onFocusIn = (e: FocusEvent) => remember(e.target);
    const onPointerDown = (e: PointerEvent) => {
      const control = e.target instanceof Element ? e.target.closest<HTMLElement>('button, a[href], [role="button"]') : null;
      if (control) remember(control);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const returnTo = trigger.current;
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) focusInto(dialog);

    const onKeyDown = (e: KeyboardEvent) => {
      const d = dialogRef.current;
      if (!d || e.defaultPrevented || e.isComposing) return;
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
      if (d && e.target instanceof Node && !d.contains(e.target)) focusInto(d);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      // Back to the trigger, unless focus already went somewhere else (a
      // panel the close opened): it is on <body> (the focused control was
      // removed with the dialog) or still inside the dialog.
      const active = document.activeElement;
      const lost = !active || active === document.body || (dialog?.contains(active) ?? false);
      if (lost && returnTo?.isConnected) returnTo.focus();
    };
  }, [open, dialogRef]);
}
