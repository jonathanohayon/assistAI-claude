// The browser's OWN leave warning (no custom modal) while a panel holds
// unsaved changes. Each panel of a page registers its own while IT is dirty,
// so the warning fires when EITHER panel is dirty, and only then.
// Client-safe; pure over the window so the suites drive it.
import { useEffect } from "react";

/** « Quitter » was chosen in the page's own window (./LeaveGuard.tsx): the browser does not ask a second time. */
let leaving = false;
export const setLeaving = (v: boolean): void => {
  leaving = v;
};

/** Registers the warning while `dirty`; returns the cleanup. */
export function mountLeaveWarning(win: Pick<Window, "addEventListener" | "removeEventListener">, dirty: boolean): () => void {
  if (!dirty) return () => {};
  const onLeave = (e: BeforeUnloadEvent) => {
    if (leaving) return;
    e.preventDefault();
    e.returnValue = "";
  };
  win.addEventListener("beforeunload", onLeave as EventListener);
  return () => win.removeEventListener("beforeunload", onLeave as EventListener);
}

/** The warning while `dirty` (a panel's own unsaved changes). */
export function useLeaveWarning(dirty: boolean): void {
  useEffect(() => mountLeaveWarning(window, dirty), [dirty]);
}
