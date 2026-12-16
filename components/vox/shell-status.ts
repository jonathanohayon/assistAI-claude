"use client";

// The /compte 404 and error pages inside the app shell (components/vox/AppShell.tsx):
//   - VoxShellStatusContext: the shell's setter for « a status page is shown ». A 404 marks NO
//     rail destination current (the address names nothing that exists; the page's own link
//     leads back to « Mes agents »). The URL alone cannot say so: on /compte/appels/<unknown id>
//     the segments still read « Appels ». An error page keeps the URL's place (the page exists,
//     it failed to load, and « Réessayer » reloads that same place).
//   - VoxChromeFallbackContext: the root layout's public header and footer, provided by
//     BodyChrome while it draws NO chrome (a /compte route, whose layout draws the shell). The
//     shell clears it for its own content. A status page that finds it set is rendered with no
//     shell around it (the /compte LAYOUT failed, so the vox root boundary caught it): it draws
//     the public chrome itself instead of a bare page (BodyChrome.tsx VoxStatusFrame).
import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";

export type VoxShellStatus = "not-found" | null;

export const VoxShellStatusContext = createContext<((status: VoxShellStatus) => void) | null>(null);

/** A 404 inside the shell: no destination current while it is shown (before paint: a layout effect). */
export function useVoxShellNotFound() {
  const set = useContext(VoxShellStatusContext);
  useLayoutEffect(() => {
    if (!set) return;
    set("not-found");
    return () => set(null);
  }, [set]);
}

export type VoxChromeFallback = { header: ReactNode; footer: ReactNode } | null;

export const VoxChromeFallbackContext = createContext<VoxChromeFallback>(null);
