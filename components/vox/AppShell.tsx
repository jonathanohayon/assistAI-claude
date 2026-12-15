"use client";

// #725: the signed-in area's left-rail app shell, STRUCTURE ONLY (neutral
// styling on the existing vox tokens; the look comes with the approved
// sketch). Mounted by app/vox-site/[locale]/compte/layout.tsx only, and only
// with VOX_APP_SHELL on (components/vox/app-shell-switch.ts); the public vox
// pages keep their header.
//   - wide (the kit's one breakpoint, 900 px; 1024 is a sketch question): a rail = the brand, ONE <nav> landmark (aria-label) with the
//     destinations (aria-current="page" on the current one, never on
//     « Documentation »), the account's agents under « Mes agents » (name +
//     state as text), and the account block at the bottom;
//   - narrow: a top bar (brand + a menu button) opening the SAME list in a
//     native <dialog> (showModal(), + lib/use-modal-dialog.ts);
//   - the content area is THE <main id={VOX_MAIN_ID}>: the root layout's skip
//     link lands there, and the page's own h1 is its title.
// Every string arrives from the server (labels, destinations, agents): this
// client file ships no copy and reads no messages.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";

import { useModalDialog } from "@/lib/use-modal-dialog";

import type { AccountSection } from "./AccountNav";
import { VOX_PATHS } from "./routes";
import { VOX_MAIN_ID } from "./shell-ids";

export type VoxShellDestination = { section: AccountSection; href: string; label: string };
/** One agent of the account in the rail: its name and its state, as words. */
export type VoxShellAgent = { id: string; name: string; href: string; state: string };
export type VoxShellLabels = {
  /** The nav landmark's (and the drawer's) accessible name. */
  nav: string;
  /** The mobile menu button. */
  menu: string;
  /** The drawer's close button. */
  close: string;
  /** The agents list under « Mes agents ». */
  agents: string;
};
export type VoxAppShellProps = {
  labels: VoxShellLabels;
  destinations: readonly VoxShellDestination[];
  docs: { href: string; label: string };
  agents: readonly VoxShellAgent[];
  /** The brand mark (the skin's Wordmark, rendered on the server). */
  brand: ReactNode;
  /** The account block slot (the rail's bottom, and the drawer's). */
  account: ReactNode;
  children: ReactNode;
};

/** The /compte child segment (useSelectedLayoutSegment in the /compte layout) → its destination; anything else → none. */
export function voxShellSectionOf(segment: string | null): AccountSection | null {
  if (!segment) return null;
  const map: Record<string, AccountSection> = {};
  for (const s of ["agents", "calls", "billing", "settings"] as const) {
    const last = VOX_PATHS[s].split("/").pop();
    if (last) map[last] = s;
  }
  return map[segment] ?? null;
}

/** The destinations list: the rail's and the drawer's (one component, one order). */
export function VoxShellList({
  destinations,
  docs,
  agents,
  current,
  agentsLabel,
  onNavigate,
}: {
  destinations: readonly VoxShellDestination[];
  docs: { href: string; label: string };
  agents: readonly VoxShellAgent[];
  current: AccountSection | null;
  agentsLabel: string;
  onNavigate?: () => void;
}) {
  return (
    <ul className="vx-app__list">
      {destinations.map((d) => (
        <li key={d.section + d.href} data-section={d.section}>
          <Link href={d.href} aria-current={d.section === current ? "page" : undefined} onClick={onNavigate}>
            {d.label}
          </Link>
          {/* The account's agents slot sits under « Mes agents »: name + state, as text (never colour alone). */}
          {d.section === "agents" && agents.length > 0 ? (
            <ul className="vx-app__agents" aria-label={agentsLabel}>
              {agents.map((a) => (
                <li key={a.id} data-agent={a.id}>
                  <Link href={a.href} onClick={onNavigate}>
                    {a.name}
                  </Link>{" "}
                  <span className="vx-app__state" data-agent-state>
                    {a.state}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
      {/* The developer documentation: a link out of the customer space, never aria-current. */}
      <li data-docs>
        <Link href={docs.href} onClick={onNavigate}>
          {docs.label}
        </Link>
      </li>
    </ul>
  );
}

/** The shell for a given current destination (the tests render this; the app renders VoxAppShell). */
export function VoxAppShellView({ current, labels, destinations, docs, agents, brand, account, children }: VoxAppShellProps & { current: AccountSection | null }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const drawerId = useId();
  const close = useCallback(() => setOpen(false), []);

  // The native <dialog> opens modal (showModal(): the browser traps and inerts too).
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // The shared keyboard + focus half: Escape, focus in and back to the menu button, Tab trapped.
  useModalDialog(open, dialogRef, close);

  const list = (onNavigate?: () => void) => (
    <VoxShellList destinations={destinations} docs={docs} agents={agents} current={current} agentsLabel={labels.agents} onNavigate={onNavigate} />
  );

  return (
    <div className="vx-app" data-app-shell>
      {/* Narrow: the top bar and its menu button. */}
      <div className="vx-app__bar">
        {brand}
        <button type="button" className="vx-app__menu" aria-haspopup="dialog" aria-expanded={open} aria-controls={drawerId} onClick={() => setOpen(true)}>
          {labels.menu}
        </button>
      </div>
      <dialog ref={dialogRef} id={drawerId} className="vx-app__drawer" aria-label={labels.nav} onClose={close}>
        <button type="button" className="vx-app__close" onClick={close}>
          {labels.close}
        </button>
        {/* Rendered only while open: the page holds ONE list (the rail's nav) otherwise. */}
        {open ? (
          <>
            {list(close)}
            <div className="vx-app__account">{account}</div>
          </>
        ) : null}
      </dialog>
      {/* Wide: the rail. */}
      <aside className="vx-app__rail">
        {brand}
        <nav className="vx-app__nav" aria-label={labels.nav}>
          {list()}
        </nav>
        <div className="vx-app__account">{account}</div>
      </aside>
      <main id={VOX_MAIN_ID} className="vx-app__main">
        {children}
      </main>
    </div>
  );
}

/** The shell in the app: the current destination is the /compte layout's selected child segment. */
export function VoxAppShell(props: VoxAppShellProps) {
  const current = voxShellSectionOf(useSelectedLayoutSegment());
  return <VoxAppShellView {...props} current={current} />;
}
