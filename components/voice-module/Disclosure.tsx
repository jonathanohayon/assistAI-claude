"use client";

// The module's disclosure (« Plus de réglages », « Réglages développeur »): a native button with aria-expanded +
// aria-controls over a region, closed on every mount, keyboard operable for free, 44 px row, chevron, logical
// alignment (cf. components/bricks/MoreSettings.tsx). The panel stays mounted (hidden) so a site's slot keeps
// its state across open / close.
import { useId, useState, type ReactNode } from "react";

import { FOCUS } from "./style-classes";

export function Disclosure({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonId = useId();
  return (
    <div data-vm-disclosure={name} className="vm-disclosure rounded-2xl border border-[var(--vm-border)] bg-[var(--vm-surface)]">
      <h3 className="m-0">
        <button
          id={buttonId}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((o) => !o)}
          className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-3 text-start text-sm font-semibold text-[var(--vm-text)] ${FOCUS}`}
        >
          <span className="min-w-0 flex-1">{title}</span>
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`h-4 w-4 shrink-0 text-[var(--vm-muted)] transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </h3>
      <div id={panelId} role="region" aria-labelledby={buttonId} hidden={!open} className="@container space-y-5 border-t border-[var(--vm-border)] px-4 py-4">
        {children}
      </div>
    </div>
  );
}
