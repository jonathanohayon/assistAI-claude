"use client";

// #725: the signed-in area's left-rail app shell (the look of the approved
// sketch, sketch/vox-left-rail 44cc5a37). Mounted by
// app/vox-site/[locale]/compte/layout.tsx only, and only with VOX_APP_SHELL on
// (VOX_APP_SHELL_SERVED, read on the server: lib/vox-app-shell-switch.ts); the public vox pages keep their header.
//   - wide (the kit's ONE breakpoint, 56.25rem / 900 px): a white sticky rail =
//     the mark, ONE <nav> landmark (aria-label) with the destinations
//     (aria-current="page" on the current one: an ultramarine bar + bold, never
//     colour alone), the account's agents under « Mes agents » (each one's
//     avatar, or its initial, with a mark on its edge whose SHAPE differs per
//     state + the state's word for screen readers; ALL of
//     them, in a sub-list of bounded height that scrolls inside itself, so
//     « Appels » stays in sight whatever the count), « Nouvel agent » (a quiet
//     link, outside the scrolling part), « Documentation » apart at the rail's
//     bottom, then the account block. Collapsible to icons (remembered per
//     viewer in localStorage; a failed read = expanded): every icon control
//     keeps its label in the accessibility tree, and that label is its tooltip
//     (shown on hover AND on keyboard focus, vox.css); the current bar stays;
//     the agents sub-list has NO collapsed form (it is not rendered: its box
//     scrolls, so it would clip the tooltips that name each avatar);
//   - narrow: a top bar (mark + « Menu ») opening the SAME body in a native
//     <dialog> (showModal() + lib/use-modal-dialog.ts);
//   - the content area is THE <main id={VOX_MAIN_ID}>: the root layout's skip
//     link lands there, and the page's own h1 is its title.
//   - the account block holds the fr / en switch (the public footer's
//     LanguageSwitch, as a named group: the page keeps ONE <nav>); none in the
//     collapsed rail;
//   - the rail re-reads after every agent write (./rail-refresh.ts: the
//     shell provides the refresh, the editor and the wizard call it; the
//     layout's railAction), never by polling.
// No motion at all (no transition, no animation). Every string arrives from
// the server (props): this client file ships no copy and reads no messages.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSelectedLayoutSegments } from "next/navigation";

import { useModalDialog } from "@/lib/use-modal-dialog";

import type { AccountSection } from "./AccountNav";
import { AgentAvatar } from "./AgentAvatar";
import { LanguageSwitch } from "./LanguageSwitch";
import type { VoxLocale } from "./locales";
import { VoxRailRefreshContext, voxRailRefresher, type VoxShellRail } from "./rail-refresh";
import { VOX_PATHS } from "./routes";
import { SignOutForm } from "./SignOutForm";
import { VOX_MAIN_ID } from "./shell-ids";
import { VoxChromeFallbackContext, VoxShellStatusContext, type VoxShellStatus } from "./shell-status";

/** The rail's agent state looks: the Pill's four server states + « À vérifier » for any other. */
export const VOX_RAIL_STATES = ["online", "off", "unreachable", "setup_incomplete", "check"] as const;
export type VoxRailState = (typeof VOX_RAIL_STATES)[number];

export type VoxShellDestination = { section: AccountSection; href: string; label: string };
/** One agent of the account in the rail: its name, its avatar (the id only; absent = the initial), its state's look and its state's word. */
export type VoxShellAgent = { id: string; name: string; href: string; avatar?: string; state: VoxRailState; stateLabel: string };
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
  /** The account block's group name. */
  account: string;
  signOut: string;
  /** The fr / en switch's group name (the footer's own label). */
  language: string;
};
export type VoxShellAccountView = {
  email: string | null;
  /** The plan line, short form (« Essai · 9 jours »), or null. */
  plan: string | null;
};
export type VoxAppShellProps = {
  /** The page's locale (the fr / en switch's current one). */
  locale: VoxLocale;
  labels: VoxShellLabels;
  homeHref: string;
  destinations: readonly VoxShellDestination[];
  docs: { href: string; label: string };
  agents: readonly VoxShellAgent[];
  newAgentHref: string;
  account: VoxShellAccountView;
  /** The sign-out form's action (the header's server action). */
  signOutAction?: () => Promise<void>;
  /**
   * The rail's re-read (compte/shell-actions.ts, bound to the locale): called after every
   * successful agent write (components/vox/rail-refresh.ts); absent = the rail stays as rendered.
   */
  railAction?: (page?: boolean) => Promise<VoxShellRail | null>;
  children: ReactNode;
};

/**
 * (c) The agents sub-list's bounded height, in rows (vox.css .vx-app__sub:
 * max-block-size = this many 44 px rows + its padding): five, the most agents an
 * account has, so none is cut (25/12). With the mark (68 px), « Mes agents » (44), this box,
 * « Nouvel agent » (44) and 16 px of margins, « Appels » ends at
 * 68 + 44 + (5 × 44 + 16) + 44 + 16 + 44 = 452 px: in sight at 568 px tall.
 */
export const VOX_RAIL_AGENTS_ROWS = 5;

/** (c) Scrolls the bounded agents list (not the page) so the open agent's row is in view; no motion. */
export function voxRevealRow(list: HTMLElement | null) {
  const row = list?.querySelector<HTMLElement>('[aria-current="page"]')?.closest("li");
  if (!list || !row) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < list.scrollTop || bottom > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - (list.clientHeight - row.offsetHeight) / 2);
}

/**
 * The /compte child segments (useSelectedLayoutSegments in the /compte layout) → the destination, the
 * open agent, and whether the page is the wizard (/compte/agents/nouveau: « Nouvel agent » is current).
 */
export function voxShellCurrentOf(segments: readonly string[]): { section: AccountSection | null; agentId: string | null; newAgent: boolean } {
  const [first, second] = segments;
  let section: AccountSection | null = null;
  for (const s of ["agents", "calls", "billing", "settings"] as const) {
    if (VOX_PATHS[s].split("/").pop() === first) section = s;
  }
  const wizard = VOX_PATHS.newAgent.split("/").pop();
  const newAgent = section === "agents" && second === wizard;
  const agentId = section === "agents" && second && !newAgent ? decodeURIComponent(second) : null;
  return { section, agentId, newAgent };
}

/**
 * The rail's place: the URL's (voxShellCurrentOf), except on a 404 shown inside the shell
 * (shell-status.ts): nothing is current there, the address names nothing that exists.
 */
export function voxShellPlaceOf(segments: readonly string[], status: VoxShellStatus): { section: AccountSection | null; agentId: string | null; newAgent: boolean } {
  return status === "not-found" ? { section: null, agentId: null, newAgent: false } : voxShellCurrentOf(segments);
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
  newAgent = false,
  icons,
  onNavigate,
}: {
  p: Omit<VoxAppShellProps, "children">;
  section: AccountSection | null;
  agentId: string | null;
  /** The wizard is open: « Nouvel agent » carries the current mark (« Mes agents » neither). */
  newAgent?: boolean;
  icons: boolean;
  onNavigate?: () => void;
}) {
  const { labels } = p;
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => voxRevealRow(listRef.current), [agentId, icons]);
  return (
    <>
      <nav className="vx-app__nav" aria-label={labels.nav}>
        <ul className="vx-app__list">
          {p.destinations.map((d) => {
            // Collapsed, the agent rows are not rendered: the destination itself keeps the current marker.
            // Expanded, an open agent's row or « Nouvel agent » (the wizard) holds the mark instead.
            const here = d.section === section && (!(agentId || newAgent) || icons);
            const ancestor = d.section === section && !!agentId && !icons;
            return (
              <li key={d.section + d.href} data-section={d.section}>
                <Link
                  href={d.href}
                  className="vx-app__item"
                  aria-current={here ? "page" : undefined}
                  data-ancestor={ancestor ? "" : undefined}
                  onClick={onNavigate}
                >
                  <Icon name={d.section} />
                  <span className="vx-app__label">{d.label}</span>
                </Link>
                {/* The agents sub-list has no collapsed form: icons mode does not render it. */}
                {d.section === "agents" && !icons ? (
                  <div className="vx-app__group">
                    {p.agents.length > 0 ? (
                      // (c) every agent, in a box of bounded height that scrolls inside itself (vox.css).
                      <ul ref={listRef} className="vx-app__sub" aria-label={labels.agents} data-agents-scroll>
                        {p.agents.map((a) => (
                          <li key={a.id} data-agent={a.id}>
                            <Link href={a.href} className="vx-app__agent" aria-current={a.id === agentId ? "page" : undefined} title={a.name} onClick={onNavigate}>
                              {/* The picture (decorative: the name is beside it), and (d) on its edge the state's mark: a
                                  SHAPE per state (vox.css); its word for screen readers right after the name. */}
                              <span className="vx-app__face">
                                <AgentAvatar avatar={a.avatar} name={a.name} alt={() => ""} size="rail" />
                                <span className="vx-app__badge" aria-hidden="true">
                                  <span className="vx-app__dot" data-state={a.state} aria-hidden="true" />
                                </span>
                              </span>
                              <span className="vx-app__name">{a.name}</span>
                              <span className="vx-sr" data-agent-state={a.state}>
                                {`, ${labels.statePrefix} ${a.stateLabel}`}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <Link href={p.newAgentHref} className="vx-app__agent vx-app__agent--new" aria-current={newAgent ? "page" : undefined} data-new-agent onClick={onNavigate}>
                      <Icon name="plus" />
                      <span className="vx-app__name">{labels.newAgent}</span>
                    </Link>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        {/* Documentation: apart, at the rail's bottom, right above the account block; a link out, never current. */}
        <ul className="vx-app__list vx-app__list--end">
          <li data-docs>
            <Link href={p.docs.href} className="vx-app__item" onClick={onNavigate}>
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
        {/* The fr / en switch the public footer holds (the shell has no footer); none in the collapsed rail (expand to switch). */}
        {icons ? null : <LanguageSwitch locale={p.locale} label={labels.language} as="group" className="vx-app__lang" />}
        <SignOutForm action={p.signOutAction} className="vx-app__out-form">
          <button type="submit" className="vx-app__out" data-leaves-page="">
            <Icon name="signOut" />
            <span className="vx-app__label">{labels.signOut}</span>
          </button>
        </SignOutForm>
      </div>
    </>
  );
}

/** The shell for a given place and rail state (the tests render this; the app renders VoxAppShell). */
export function VoxAppShellView({
  section,
  agentId,
  newAgent = false,
  icons,
  onToggle,
  children,
  ...p
}: VoxAppShellProps & { section: AccountSection | null; agentId: string | null; newAgent?: boolean; icons: boolean; onToggle?: () => void }) {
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

  // (b) In the collapsed rail the mark shows « V » only: its name (aria-label) is also its tooltip.
  const mark = (tip: boolean) => (
    <Link className="vx-mark vx-app__mark" href={p.homeHref} aria-label={labels.home}>
      <span className="vx-app__mark-full">Vox Tamara</span>
      <span className="vx-app__mark-short" aria-hidden="true">
        V
      </span>
      {tip ? (
        <span className="vx-app__label" aria-hidden="true">
          {labels.home}
        </span>
      ) : null}
    </Link>
  );

  return (
    <div className="vx-app" data-app-shell data-rail={icons ? "icons" : "full"}>
      {/* Narrow: the top bar and its menu button. */}
      <div className="vx-app__bar">
        {mark(false)}
        <button type="button" className="vx-app__menu" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <Icon name="menu" />
          <span>{labels.menu}</span>
        </button>
      </div>
      {/* Wide: the rail. */}
      <aside className="vx-app__rail" id={railId}>
        <div className="vx-app__head">
          {mark(icons)}
          {/* An icon button in both states: its label is visually hidden and is its tooltip (vox.css). */}
          <button type="button" className="vx-app__collapse" aria-controls={railId} aria-expanded={!icons} onClick={onToggle}>
            <Icon name={icons ? "expand" : "collapse"} />
            <span className="vx-app__label">{icons ? labels.expand : labels.collapse}</span>
          </button>
        </div>
        <VoxRailBody p={p} section={section} agentId={agentId} newAgent={newAgent} icons={icons} />
      </aside>
      <dialog ref={dialogRef} className="vx-app__drawer" aria-labelledby={drawerTitle} onClose={close}>
        <div className="vx-app__head">
          <h2 id={drawerTitle} className="vx-sr">
            {labels.menuTitle}
          </h2>
          {mark(false)}
          <button ref={closeRef} type="button" className="vx-close" aria-label={labels.close} onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        {/* Rendered only while open: the page holds ONE nav (the rail's) otherwise. */}
        {open ? <VoxRailBody p={p} section={section} agentId={agentId} newAgent={newAgent} icons={false} onNavigate={close} /> : null}
      </dialog>
      <main id={VOX_MAIN_ID} className="vx-app__main">
        {/* The shell is here: a status page below draws no chrome of its own (shell-status.ts). */}
        <VoxChromeFallbackContext.Provider value={null}>{children}</VoxChromeFallbackContext.Provider>
      </main>
    </div>
  );
}

/** The rail's data on screen: the latest re-read, else the layout's props. */
export function voxRailShown(props: Pick<VoxAppShellProps, "agents" | "account">, fresh: VoxShellRail | null): VoxShellRail {
  return fresh ?? { agents: [...props.agents], plan: props.account.plan };
}

/** The shell in the app: the place is the /compte layout's selected segments; the rail state is remembered. */
export function VoxAppShell({ railAction, ...props }: VoxAppShellProps) {
  // A /compte 404 (compte/not-found.tsx) sets the status while shown: no destination current.
  const [status, setStatus] = useState<VoxShellStatus>(null);
  const { section, agentId, newAgent } = voxShellPlaceOf(useSelectedLayoutSegments(), status);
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
  // After an agent write, the rail re-reads (rail-refresh.ts); the page below is never re-rendered by it.
  const [fresh, setFresh] = useState<VoxShellRail | null>(null);
  // A new layout render (new props) wins over an older re-read (React's « adjust state on a prop change »).
  const [seen, setSeen] = useState(props.agents);
  if (seen !== props.agents) {
    setSeen(props.agents);
    setFresh(null);
  }
  const refresh = useMemo(() => {
    const run = voxRailRefresher(railAction, setFresh);
    return (page?: boolean) => void run(page);
  }, [railAction]);
  const shown = voxRailShown(props, fresh);
  return (
    <VoxRailRefreshContext.Provider value={refresh}>
      <VoxShellStatusContext.Provider value={setStatus}>
        <VoxAppShellView {...props} agents={shown.agents} account={{ ...props.account, plan: shown.plan }} section={section} agentId={agentId} newAgent={newAgent} icons={icons} onToggle={toggle} />
      </VoxShellStatusContext.Provider>
    </VoxRailRefreshContext.Provider>
  );
}
