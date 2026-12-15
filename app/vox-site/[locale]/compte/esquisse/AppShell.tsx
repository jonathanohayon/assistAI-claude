"use client";

// #725 SKETCH ONLY (throwaway branch): the signed-in area's own shell, a left
// rail in place of the public header + the account tabs.
//   ≥ 1024: a sticky left rail (mark, the destinations with icon + label, the
//           account's agents nested under « Mes agents », the account block at
//           the bottom), collapsible to icons; the state is remembered
//           (localStorage, a per-viewer convenience: a failed read = expanded).
//   < 1024: no rail; a top bar (mark + « Menu ») opening the SAME rail body
//           in a native <dialog> drawer: showModal() + lib/use-modal-dialog.ts
//           (Escape, every Tab trapped, focus back to « Menu »).
// The current destination: an ultramarine bar + bold weight + aria-current
// (never colour alone). No motion at all (no transition, no animation), so
// reduced motion has nothing to cancel.
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { useModalDialog } from "@/lib/use-modal-dialog";

import type { SketchCopy } from "./copy";
import type { DocPlacement } from "./mock";

export type ShellSection = "agents" | "calls" | "billing" | "settings" | "docs";
export type ShellAgentState = "online" | "off" | "unreachable" | "setup_incomplete";

export type ShellProps = {
  copy: SketchCopy;
  /** Existing words, from messages/vox (the page reads them). */
  words: {
    navLabel: string;
    skip: string;
    signOut: string;
    states: Record<ShellAgentState, string>;
  };
  homeHref: string;
  items: { key: Exclude<ShellSection, "docs">; href: string; label: string }[];
  doc: { href: string; label: string; placement: DocPlacement };
  agents: { id: string; name: string; state: ShellAgentState; href: string }[];
  newAgentHref: string;
  current: ShellSection;
  currentAgentId?: string;
  account: { email: string };
  railStart: "icons" | null;
  children: ReactNode;
};

const RAIL_KEY = "vx-sketch-rail";
const CONTENT_ID = "vx-app-content";

// ── Icons (20 px, currentColor, decorative: the label names the link) ──────
const PATHS: Record<string, string> = {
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
};
function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="vx-app__icon" width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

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

/** The rail's body: the SAME tree in the desktop rail and in the mobile drawer. */
function RailBody({ p, icons, onNavigate }: { p: ShellProps; icons: boolean; onNavigate?: () => void }) {
  const { copy, words } = p;
  const docItem = (
    <li>
      <Link href={p.doc.href} className="vx-app__item" data-docs title={icons ? p.doc.label : undefined} onClick={onNavigate}>
        <Icon name="docs" />
        <span className="vx-app__label">{p.doc.label}</span>
      </Link>
    </li>
  );
  return (
    <>
      <nav className="vx-app__nav" aria-label={words.navLabel}>
        <ul className="vx-app__list">
          {p.items.map((it) => {
            const here = it.key === p.current && !p.currentAgentId;
            const ancestor = it.key === p.current && !!p.currentAgentId;
            return (
              <li key={it.key}>
                <Link
                  href={it.href}
                  className="vx-app__item"
                  aria-current={here ? "page" : undefined}
                  data-ancestor={ancestor ? "" : undefined}
                  title={icons ? it.label : undefined}
                  onClick={onNavigate}
                >
                  <Icon name={it.key} />
                  <span className="vx-app__label">{it.label}</span>
                </Link>
                {it.key === "agents" && !icons ? (
                  <ul className="vx-app__sub" aria-label={copy.agentsList}>
                    {p.agents.map((a) => (
                      <li key={a.id}>
                        <Link href={a.href} className="vx-app__agent" aria-current={a.id === p.currentAgentId ? "page" : undefined} onClick={onNavigate}>
                          <span className="vx-app__dot" data-state={a.state} aria-hidden="true" />
                          <span className="vx-app__name">{a.name}</span>
                          <span className="vx-sr">
                            , {copy.statePrefix} {words.states[a.state]}
                          </span>
                        </Link>
                      </li>
                    ))}
                    <li>
                      <Link href={p.newAgentHref} className="vx-app__agent vx-app__agent--new" onClick={onNavigate}>
                        <Icon name="plus" />
                        <span className="vx-app__name">{copy.newAgent}</span>
                      </Link>
                    </li>
                  </ul>
                ) : null}
              </li>
            );
          })}
          {/* Placement (a): Documentation as a sixth destination. */}
          {p.doc.placement === "a" ? docItem : null}
        </ul>
        {/* Placement (b, VP's lean): Documentation at the rail's bottom, right above the account block. */}
        {p.doc.placement === "b" ? <ul className="vx-app__list vx-app__list--end">{docItem}</ul> : null}
      </nav>
      <div className="vx-app__account" aria-label={copy.account} role="group">
        <span className="vx-app__avatar" aria-hidden="true">
          {p.account.email.charAt(0).toUpperCase()}
        </span>
        <div className="vx-app__who">
          <p className="vx-app__email">{p.account.email}</p>
          <p className="vx-app__plan">{copy.plan}</p>
        </div>
        {/* Sketch: the real shell posts the sign-out server action here (Shell.tsx's form). */}
        <button type="button" className="vx-app__out" title={icons ? words.signOut : undefined}>
          <Icon name="signOut" />
          <span className="vx-app__label">{words.signOut}</span>
        </button>
      </div>
    </>
  );
}

export function AppShell(p: ShellProps) {
  const { copy, words } = p;
  const railId = useId();
  // The rail starts expanded (server render), then takes the remembered state; ?rail=icons forces icons.
  const [icons, setIcons] = useState(p.railStart === "icons");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the remembered state exists only in the browser
    if (p.railStart === null) setIcons(readRail());
  }, [p.railStart]);
  const toggle = () => {
    setIcons((v) => {
      writeRail(!v);
      return !v;
    });
  };

  // The mobile drawer: a native <dialog> (showModal) + the shared modal hook.
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useModalDialog(open, dialogRef, close, closeRef);
  const drawerTitle = useId();

  const mark = (
    <Link className="vx-mark vx-app__mark" href={p.homeHref} aria-label={copy.homeLabel}>
      <span className="vx-app__mark-full">Vox Tamara</span>
      <span className="vx-app__mark-short" aria-hidden="true">
        V
      </span>
    </Link>
  );

  return (
    <div className="vx-app" data-rail={icons ? "icons" : "full"}>
      <a className="vx-skip" href={`#${CONTENT_ID}`}>
        {words.skip}
      </a>

      {/* < 1024: the top bar. */}
      <div className="vx-app__bar">
        {mark}
        <button type="button" className="vx-app__menu" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <Icon name="menu" />
          <span>{copy.menu}</span>
        </button>
      </div>

      {/* ≥ 1024: the rail. */}
      <aside className="vx-app__rail" id={railId}>
        <div className="vx-app__head">
          {mark}
          <button type="button" className="vx-app__collapse" aria-controls={railId} aria-expanded={!icons} onClick={toggle}>
            <Icon name={icons ? "expand" : "collapse"} />
            <span className="vx-sr">{icons ? copy.expand : copy.collapse}</span>
          </button>
        </div>
        <RailBody p={p} icons={icons} />
      </aside>

      <dialog ref={dialogRef} className="vx-app__drawer" aria-labelledby={drawerTitle} aria-modal="true" tabIndex={-1} onClose={close}>
        <div className="vx-app__head">
          <h2 id={drawerTitle} className="vx-sr">
            {copy.menuTitle}
          </h2>
          {mark}
          <button ref={closeRef} type="button" className="vx-close" aria-label={copy.close} onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        {open ? <RailBody p={p} icons={false} onNavigate={close} /> : null}
      </dialog>

      <div className="vx-app__content" id={CONTENT_ID}>
        {p.children}
      </div>
    </div>
  );
}
