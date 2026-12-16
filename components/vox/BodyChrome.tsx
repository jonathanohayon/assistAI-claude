"use client";

// #725: with VOX_APP_SHELL on, the root vox layout's body chrome per route: the
// /compte pages render inside the app shell (their layout draws the rail and
// THE <main>), every other vox page keeps the public header, main and footer.
// The root layout cannot read the path (it does not re-render on navigation),
// so this client piece reads its selected child segment. The header and the
// footer are rendered on the server and arrive as nodes.
import { useContext, type ReactNode } from "react";
import { useSelectedLayoutSegment } from "next/navigation";

import { VOX_ACCOUNT_SEGMENT } from "./app-shell-switch";
import { VOX_MAIN_ID } from "./shell-ids";
import { VoxChromeFallbackContext } from "./shell-status";

/** The root layout's selected child segment → which chrome the page gets. */
export function voxChromeOf(segment: string | null): "app" | "public" {
  return segment === VOX_ACCOUNT_SEGMENT ? "app" : "public";
}

/** The public chrome: today's header, main and footer. */
export function PublicChrome({ header, footer, children }: { header: ReactNode; footer: ReactNode; children: ReactNode }) {
  return (
    <>
      {header}
      <main id={VOX_MAIN_ID}>{children}</main>
      {footer}
    </>
  );
}

export function VoxBodyChrome({ header, footer, children }: { header: ReactNode; footer: ReactNode; children: ReactNode }) {
  const chrome = voxChromeOf(useSelectedLayoutSegment());
  // App chrome = none here: the /compte layout draws the shell. If that layout fails, the vox root
  // boundary's status page has no shell around it: the header and footer wait for it (VoxStatusFrame).
  return chrome === "app" ? (
    <VoxChromeFallbackContext.Provider value={{ header, footer }}>{children}</VoxChromeFallbackContext.Provider>
  ) : (
    <PublicChrome header={header} footer={footer}>
      {children}
    </PublicChrome>
  );
}

/**
 * The vox root 404 / error page's frame: nothing on a public page (the public chrome is there) or
 * inside the shell; the public chrome when it would otherwise render bare (a /compte route whose
 * layout failed: no shell, no header, no main).
 */
export function VoxStatusFrame({ children }: { children: ReactNode }) {
  const fallback = useContext(VoxChromeFallbackContext);
  return fallback ? (
    <PublicChrome header={fallback.header} footer={fallback.footer}>
      {children}
    </PublicChrome>
  ) : (
    <>{children}</>
  );
}
