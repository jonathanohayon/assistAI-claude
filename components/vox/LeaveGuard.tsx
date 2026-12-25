"use client";

// Unsaved changes and a click that leaves the page INSIDE the app (a link, the language switch, « Se déconnecter »):
// Next moves without a page load, so the browser's own warning (./leave-warning.ts) never fires. While `active`, the
// click is held and a window asks; « Quitter » makes the very same click again, once, « Rester » (also Escape, the
// cross, a click outside) changes nothing. The browser's Back button inside the app asks
// nothing: an agent's page and its set-up put what was typed back on return (./unsaved-memory.ts).
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { setLeaving } from "./leave-warning";

/** The element whose click leaves the page (null = it stays): a link to another page in this tab, or a [data-leaves-page] button. */
export function leavingTarget(e: MouseEvent, here: Pick<Location, "origin" | "pathname" | "search">): HTMLElement | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const from = e.target as Element | null;
  const el = from?.closest?.<HTMLElement>("a[href], [data-leaves-page]") ?? null;
  if (!el || el.hasAttribute("data-leaves-page")) return el;
  const a = el as HTMLAnchorElement;
  if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  const to = new URL(a.href, here.origin);
  // Another site (or mailto:): a page load, the browser's own warning. The same page (a #link): nothing is left.
  if (to.origin !== here.origin || (to.pathname === here.pathname && to.search === here.search)) return null;
  return a;
}

/** `fresh`: an agent not created yet (the set-up): nothing of it exists, so the window does not speak of changes. */
/** `onLeave`: « Quitter » was pressed, what was typed is given up. */
export function LeaveGuard({ active, fresh = false, onLeave }: { active: boolean; fresh?: boolean; onLeave?: () => void }) {
  const t = useTranslations("Vox.account.agent.leave");
  const [held, setHeld] = useState<HTMLElement | null>(null);
  const passing = useRef(false);

  useEffect(() => {
    if (!active) return;
    // Capture on the window: before the links' own handlers, so nothing starts to move.
    const onClick = (e: MouseEvent) => {
      if (passing.current) return;
      const el = leavingTarget(e, window.location);
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      setHeld(el);
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, [active]);

  useEffect(() => () => setLeaving(false), []);

  // « Rester » is the one selected as the window opens (a <dialog> would take its first control, the cross). After the
  // Dialog's own effect, which opened it.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (held) root.current?.querySelector<HTMLElement>("[data-leave-stay]")?.focus();
  }, [held]);

  const stay = () => setHeld(null);
  const leave = () => {
    const el = held;
    setHeld(null);
    if (!el) return;
    onLeave?.();
    passing.current = true;
    setLeaving(true);
    el.click();
    passing.current = false;
    // The page is still here after a while (a refused sign-out, a lost connection): it warns again.
    window.setTimeout(() => setLeaving(false), 10_000);
  };

  return (
    // The window's own ground is its ::backdrop, whose clicks land on the <dialog> itself.
    <div ref={root} onClick={(e) => (e.target instanceof HTMLDialogElement ? stay() : undefined)} data-leave-guard="">
      <Dialog
        open={held !== null}
        onClose={stay}
        title={t("title")}
        actions={
          <>
            <Button onClick={stay} data-leave-stay="">
              {t("stay")}
            </Button>
            <Button variant="secondary" onClick={leave} data-leave-go="">
              {t("go")}
            </Button>
          </>
        }
      >
        <p>{t(fresh ? "bodyNew" : "body")}</p>
      </Dialog>
    </div>
  );
}
