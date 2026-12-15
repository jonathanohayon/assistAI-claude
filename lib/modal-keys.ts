// A modal dialog's keyboard, as a pure function (WAI-ARIA dialog pattern):
//   Escape          closes the dialog (the same path as its X);
//   Tab / Shift+Tab stay inside, and EVERY one is ours: Tab goes to the next
//                   control, Shift+Tab to the previous, wrapping at the ends;
//                   with focus not on one of the dialog's controls (the dialog
//                   itself, or anything outside it) Tab goes to the first,
//                   Shift+Tab to the last; with no control at all focus holds.
//                   Never the browser's own Tab: Safari's default Tab SKIPS
//                   buttons and links, so a middle Tab left to it walked out
//                   of the dialog to <body> (proven on WebKit 15/12).
//   anything else   is not ours (null): the browser does its usual thing.
// Direction-free: Tab follows the DOM order in ltr and rtl (he) alike.
// Pure, zero imports. lib/use-modal-dialog.ts applies it to the DOM;
// scripts/tests/modal-keys.test.ts pins it.

export type ModalKeyAction =
  | { kind: "close" }
  | { kind: "focus"; index: number }
  | { kind: "hold" }
  | null;

/**
 * @param count   how many focusable controls the dialog has (in DOM order)
 * @param current the focused element's index among them, -1 when focus is
 *                on none of them
 */
export function modalKeyAction(key: string, shiftKey: boolean, count: number, current: number): ModalKeyAction {
  if (key === "Escape") return { kind: "close" };
  if (key !== "Tab") return null;
  if (count <= 0) return { kind: "hold" };
  const last = count - 1;
  if (current < 0 || current > last) return { kind: "focus", index: shiftKey ? last : 0 };
  if (shiftKey) return { kind: "focus", index: current === 0 ? last : current - 1 };
  return { kind: "focus", index: current === last ? 0 : current + 1 };
}

/** What Tab can land on inside the dialog (visibility is checked separately); an iframe (the billing payment form) is a stop, the browser walks inside it. */
export const MODAL_FOCUSABLE =
  'a[href], iframe, button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Where focus goes on open: the first field, else the dialog itself. */
export const MODAL_FIRST_FIELD = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';
