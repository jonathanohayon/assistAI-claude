"use client";

// « Se déconnecter »: the server action's form. The app moves on without a page load, so what was typed and kept in this
// page's memory (./unsaved-memory.ts) is emptied here.
import type { ReactNode } from "react";

import { forgetAllUnsaved } from "./unsaved-memory";

export function SignOutForm({ action, className, children }: { action: (() => Promise<void>) | undefined; className: string; children: ReactNode }) {
  return (
    <form action={action} className={className} onSubmit={forgetAllUnsaved}>
      {children}
    </form>
  );
}
