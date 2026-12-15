"use client";

// #725: with VOX_APP_SHELL on, the root vox layout's body chrome per route: the
// /compte pages render inside the app shell (their layout draws the rail and
// THE <main>), every other vox page keeps the public header, main and footer.
// The root layout cannot read the path (it does not re-render on navigation),
// so this client piece reads its selected child segment. The header and the
// footer are rendered on the server and arrive as nodes.
import type { ReactNode } from "react";
import { useSelectedLayoutSegment } from "next/navigation";

import { VOX_ACCOUNT_SEGMENT } from "./app-shell-switch";
import { VOX_MAIN_ID } from "./shell-ids";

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
  return chrome === "app" ? <>{children}</> : <PublicChrome header={header} footer={footer}>{children}</PublicChrome>;
}
