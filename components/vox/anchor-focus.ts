"use client";

// A link to a card of ANOTHER page (« Tester en direct » from the set-up's last step): the page opens at the card and the
// keyboard's place follows, so the next Tab is the card's own button. The browser only does it on a full load, and the
// app's own navigation scrolls without moving the focus. Nothing without that fragment in the address.
import { useEffect } from "react";

type Place = {
  location: { hash: string; pathname: string; search: string };
  history: { replaceState(data: null, unused: string, url: string): void };
  document: { getElementById(id: string): Pick<HTMLElement, "scrollIntoView" | "focus"> | null };
};

export function focusAnchor(win: Place, id: string): boolean {
  const el = win.location.hash === `#${id}` ? win.document.getElementById(id) : null;
  if (!el) return false;
  // The card's scroll margin (vox.css) keeps it clear of the narrow screens' top bar.
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
  // Once per arrival: with the fragment left there, the card drawn again after a save would pull the page back to it.
  win.history.replaceState(null, "", win.location.pathname + win.location.search);
  return true;
}

export function useAnchorFocus(id: string | undefined): void {
  useEffect(() => {
    if (id) focusAnchor(window, id);
  }, [id]);
}
