"use client";

// #725: the signed-in area's left-rail app shell (the look of the approved
// sketch, sketch/vox-left-rail 44cc5a37). Mounted by
// app/vox-site/[locale]/compte/layout.tsx only, and only with VOX_APP_SHELL on
// (components/vox/app-shell-switch.ts); the public vox pages keep their header.
//   - wide (the kit's ONE breakpoint, 56.25rem / 900 px): a white sticky rail =
//     the mark, ONE <nav> landmark (aria-label) with the destinations
//     (aria-current="page" on the current one: an ultramarine bar + bold, never
//     colour alone), the account's agents under « Mes agents » (a dot whose
//     SHAPE differs per state + the state's word for screen readers; capped at
//     VOX_RAIL_AGENTS_MAX + « Tous les agents »), « Nouvel agent » (a quiet
//     link), « Documentation » apart at the rail's bottom, then the account
//     block. Collapsible to icons (remembered per viewer in localStorage; a
//     failed read = expanded): every icon link keeps its label in the
//     accessibility tree and a title tooltip; the current bar stays; the agents
//     sub-list has NO collapsed form (it is not rendered);
//   - narrow: a top bar (mark + « Menu ») opening the SAME body in a native
//     <dialog> (showModal() + lib/use-modal-dialog.ts);
//   - the content area is THE <main id={VOX_MAIN_ID}>: the root layout's skip
//     link lands there, and the page's own h1 is its title.
// No motion at all (no transition, no animation). Every string arrives from
// the server (props): this client file ships no copy and reads no messages.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSelectedLayoutSegments } from "next/navigation";

import { useModalDialog } from "@/lib/use-modal-dialog";

import type { AccountSection } from "./AccountNav";
import { VOX_PATHS } from "./routes";
import { VOX_MAIN_ID } from "./shell-ids";

/** The rail's agent state looks: the Pill's four server states + « À vérifier » for any other. */
export const VOX_RAIL_STATES = ["online", "off", "unreachable", "setup_incomplete", "check"] as const;
export type VoxRailState = (typeof VOX_RAIL_STATES)[number];

export type VoxShellDestination = { section: AccountSection; href: string; label: string };
/** One agent of the account in the rail: its name, its state's look and its state's word. */
export type VoxShellAgent = { id: string; name: string; href: string; state: VoxRailState; stateLabel: string };
export type VoxShellLabels = {
  /** The nav landmark's accessible name. */
  nav: string;
  /** The mark's accessible name (the link to the vox home). */
  home: string;
  menu: string;
  /** The drawer's (visually hidden) title. */
  menuTitle: string;
  close: string;
  collapse: string;
  expand: string;
  /** The agents sub-list's name. */
  agents: string;
  /** Before each agent's state word, for screen readers (« état : »). */
  statePrefix: string;
  newAgent: string;
  allAgents: string;
  /** The account block's group name. */
  account: string;
  signOut: string;
};
export type VoxShellAccountView = {
  email: string | null;
  /** The plan line, short form (« Essai · 9 jours »), or null. */
  plan: string | null;
};
export type VoxAppShellProps = {
  labels: VoxShellLabels;
  homeHref: string;
  destinations: readonly VoxShellDestination[];
  docs: { href: string; label: string };
  agents: readonly VoxShellAgent[];
  newAgentHref: string;
  allAgentsHref: string;
  account: VoxShellAccountView;
  /** The sign-out form's action (the header's server action). */
  signOutAction?: () => Promise<void>;
  children: ReactNode;
};

/**
 * (c) The agents shown under « Mes agents »: at most this many rows, then
 * « Tous les agents ». With the mark (68 px), « Mes agents », these rows,
 * « Nouvel agent » and « Tous les agents » at 44 px each, « Appels » starts
 * at 68 + 44 × (1 + 4 + 2) + 12 = 388 px: in sight at 720 px tall.
 */
export const VOX_RAIL_AGENTS_MAX = 4;

/** The rows shown: the first `max`, the open agent always among them (it takes the last row when beyond). */
export function voxRailAgentsShown<A extends { id: string }>(agents: readonly A[], currentId: string | null, max: number = VOX_RAIL_AGENTS_MAX): { shown: A[]; more: boolean } {
  if (agents.length <= max) return { shown: [...agents], more: false };
  const shown = agents.slice(0, max);
  const open = currentId ? agents.find((a) => a.id === currentId) : undefined;
  if (open && !shown.includes(open)) shown[max - 1] = open;
  return { shown, more: true };
}

/** The /compte child segments (useSelectedLayoutSegments in the /compte layout) → the destination and the open agent. */
export function voxShellCurrentOf(segments: readonly string[]): { section: AccountSection | null; agentId: string | null } {
  const [first, second] = segments;
  let section: AccountSection | null = null;
  for (const s of ["agents", "calls", "billing", "settings"] as const) {
    if (VOX_PATHS[s].split("/").pop() === first) section = s;
  }
  const newAgent = VOX_PATHS.newAgent.split("/").pop();
  const agentId = section === "agents" && second && second !== newAgent ? decodeURIComponent(second) : null;
  return { section, agentId };
}

// ── Icons (20 px, currentColor, decorative: the label names the control) ────
const PATHS = {
  agents: "M10 3a3.2 3.2 0 1 1 0 6.4A3.2 3.2 0 0 1 10 3Zm-6 14c.6-3.2 3-5 6-5s5.4 1.8 6 5",
  calls: "M6.2 3.5 8 7.4 6.6 8.8a9 9 0 0 0 4.6 4.6l1.4-1.4 3.9 1.8-.5 2.6c-6.6.4-12.6-5.6-12.2-12.2Z",
  billing: "M3 5.5h14v9H3Zm0 3h14M6 12h3",
  settings: "M10 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm0-4v2m0 10v2m7-7h-2M5 10H3m11.9-4.9-1.4 1.4m-7 7-1.4 1.4m9.8 0-1.4-1.4m-7-7L5.1 5.1",
  docs: "M4 4.5c2-.8 4-.8 6 .5 2-1.3 4-1.3 6-.5v11c-2-.8-4-.8-6 .5-2-1.3-4-1.3-6-.5Zm6 .5v11",
  plus: "M10 4v12M4 10h12",
  menu: "M3 6h14M3 10h14M3 14h14",
  close: "M5 5l10 10M15 5 5 15",
  collapse: "M12 5l-5 5 5 5",
  expand: "M8 5l5 5-5 5",
  signOut: "M8 4H4v12h4m3-9 3 3-3 3m3-3H8",
} as const;
function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="vx-app__icon" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const RAIL_KEY = "vx-rail";
function readRail(): boolean {
  try {
    return window.localStorage.getItem(RAIL_KEY) === "icons";
  } catch {
    return false;
  }
}
function writeRail(icons: boolean) {
  try {
    window.localStorage.setItem(RAIL_KEY, icons ? "icons" : "full");
  } catch {
    // A blocked storage only loses the memory, never the toggle.
  }
}

/** The rail's body: the SAME tree in the wide rail and in the narrow drawer. */
export function VoxRailBody({
  p,
  section,
  agentId,
  icons,
  onNavigate,
}: {
  p: Omit<VoxAppShellProps, "children">;
  section: AccountSection | null;
  agentId: string | null;
  icons: boolean;
  onNavigate?: () => void;
}) {
  const { labels } = p;
  const { shown, more } = voxRailAgentsShown(p.agents, agentId);
  // (b) collapsed: the label stays (visually hidden) and the title is the tooltip.
  const tip = (label: string) => (icons ? label : undefined);
  return (
    <>
      <nav className="vx-app__nav" aria-label={labels.nav}>
        <ul className="vx-app__list">
          {p.destinations.map((d) => {
            // Collapsed, the agent rows are not rendered: the destination itself keeps the current marker.
            const here = d.section === section && (!agentId || icons);
            const ancestor = d.section === section && !!agentId && !icons;
            return (
              <li key={d.section + d.href} data-section={d.section}>
                <Link
                  href={d.href}
                  className="vx-app__item"
                  aria-current={here ? "page" : undefined}
                  data-ancestor={ancestor ? "" : undefined}
                  title={tip(d.label)}
                  onClick={onNavigate}
                >
                  <Icon name={d.section} />
                  <span className="vx-app__label">{d.label}</span>
                </Link>
                {/* The agents sub-list has no collapsed form: icons mode does not render it. */}
                {d.section === "agents" && !icons ? (
                  <ul className="vx-app__sub" aria-label={labels.agents}>
                    {shown.map((a) => (
                      <li key={a.id} data-agent={a.id}>
                        <Link href={a.href} className="vx-app__agent" aria-current={a.id === agentId ? "page" : undefined} title={a.name} onClick={onNavigate}>
                          {/* (d) the dot's SHAPE per state (vox.css); its word for screen readers right after the name. */}
                          <span className="vx-app__dot" data-state={a.state} aria-hidden="true" />
                          <span className="vx-app__name">{a.name}</span>
                          <span className="vx-sr" data-agent-state={a.state}>
                            {`, ${labels.statePrefix} ${a.stateLabel}`}
                          </span>
                        </Link>
                      </li>
                    ))}
                    {more ? (
                      <li data-all-agents>
                        <Link href={p.allAgentsHref} className="vx-app__agent vx-app__agent--all" onClick={onNavigate}>
                          <span className="vx-app__name">{labels.allAgents}</span>
                        </Link>
                      </li>
                    ) : null}
                    <li data-new-agent>
                      <Link href={p.newAgentHref} className="vx-app__agent vx-app__agent--new" onClick={onNavigate}>
                        <Icon name="plus" />
                        <span className="vx-app__name">{labels.newAgent}</span>
                      </Link>
                    </li>
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
        {/* Documentation: apart, at the rail's bottom, right above the account block; a link out, never current. */}
        <ul className="vx-app__list vx-app__list--end">
          <li data-docs>
            <Link href={p.docs.href} className="vx-app__item" title={tip(p.docs.label)} onClick={onNavigate}>
              <Icon name="docs" />
              <span className="vx-app__label">{p.docs.label}</span>
            </Link>
          </li>
        </ul>
      </nav>
      <div className="vx-app__account" role="group" aria-label={labels.account}>
        <span className="vx-app__avatar" aria-hidden="true">
          {(p.account.email ?? "?").charAt(0).toUpperCase()}
        </span>
        <div className="vx-app__who">
          {/* (a) the e-mail may ellipsize: its full value in a title; the plan line wraps, never clips. */}
          {p.account.email ? (
            <p className="vx-app__email" title={p.account.email} data-account-email>
              {p.account.email}
            </p>
          ) : null}
          {p.account.plan ? (
            <p className="vx-app__plan" data-account-plan>
              {p.account.plan}
            </p>
          ) : null}
        </div>
        <form action={p.signOutAction} className="vx-app__out-form">
          <button type="submit" className="vx-app__out" title={tip(labels.signOut)}>
            <Icon name="signOut" />
            <span className="vx-app__label">{labels.signOut}</span>
          </button>
        </form>
      </div>
    </>
  );
}

/** The shell for a given place and rail state (the tests render this; the app renders VoxAppShell). */
export function VoxAppShellView({
  section,
  agentId,
  icons,
  onToggle,
  children,
  ...p
}: VoxAppShellProps & { section: AccountSection | null; agentId: string | null; icons: boolean; onToggle?: () => void }) {
  const { labels } = p;
  const railId = useId();
  const drawerTitle = useId();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);

  // The native <dialog> opens modal (showModal(): the browser traps and inerts too).
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // The shared keyboard + focus half: Escape, focus in (the close button) and back to « Menu », Tab trapped.
  useModalDialog(open, dialogRef, close, closeRef);

  const mark = (
    <Link className="vx-mark vx-app__mark" href={p.homeHref} aria-label={labels.home} title={icons ? labels.home : undefined}>
      <span className="vx-app__mark-full">Vox Tamara</span>
      <span className="vx-app__mark-short" aria-hidden="true">
        V
      </span>
    </Link>
  );

  return (
    <div className="vx-app" data-app-shell data-rail={icons ? "icons" : "full"}>
      {/* Narrow: the top bar and its menu button. */}
      <div className="vx-app__bar">
        {mark}
        <button type="button" className="vx-app__menu" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <Icon name="menu" />
          <span>{labels.menu}</span>
        </button>
      </div>
      {/* Wide: the rail. */}
      <aside className="vx-app__rail" id={railId}>
        <div className="vx-app__head">
          {mark}
          <button type="button" className="vx-app__collapse" aria-controls={railId} aria-expanded={!icons} title={icons ? labels.expand : labels.collapse} onClick={onToggle}>
            <Icon name={icons ? "expand" : "collapse"} />
            <span className="vx-sr">{icons ? labels.expand : labels.collapse}</span>
          </button>
        </div>
        <VoxRailBody p={p} section={section} agentId={agentId} icons={icons} />
      </aside>
      <dialog ref={dialogRef} className="vx-app__drawer" aria-labelledby={drawerTitle} onClose={close}>
        <div className="vx-app__head">
          <h2 id={drawerTitle} className="vx-sr">
            {labels.menuTitle}
          </h2>
          {mark}
          <button ref={closeRef} type="button" className="vx-close" aria-label={labels.close} onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        {/* Rendered only while open: the page holds ONE nav (the rail's) otherwise. */}
        {open ? <VoxRailBody p={p} section={section} agentId={agentId} icons={false} onNavigate={close} /> : null}
      </dialog>
      <main id={VOX_MAIN_ID} className="vx-app__main">
        {children}
      </main>
    </div>
  );
}

/** The shell in the app: the place is the /compte layout's selected segments; the rail state is remembered. */
export function VoxAppShell(props: VoxAppShellProps) {
  const { section, agentId } = voxShellCurrentOf(useSelectedLayoutSegments());
  // Expanded on the server render, then the remembered state (browser only).
  const [icons, setIcons] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the remembered state exists only in the browser
    setIcons(readRail());
  }, []);
  const toggle = useCallback(() => {
    setIcons((v) => {
      writeRail(!v);
      return !v;
    });
  }, []);
  return <VoxAppShellView {...props} section={section} agentId={agentId} icons={icons} onToggle={toggle} />;
}
