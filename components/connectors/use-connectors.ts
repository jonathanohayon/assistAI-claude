"use client";

// Headless state for the connectors list (C1b): everything ConnectorsPanel
// does, minus the markup, so another site can draw its own list over the
// same rules and the same requests (./connector-actions.ts):
//   the legacy (derived) card
//     toggle → PUT /api/dashboard/tools { tools: { clientAgent: { enabled } } }.
//              Switched ON, then GET /api/dashboard/connectors: the page
//              becomes the SERVER's (B7: it may be setup_incomplete), the
//              switched state only while that read runs or when it fails.
//              Switched OFF: the switched "off" card, no read. A secret the
//              server generated in that save's answer (#437) is handed to
//              the editor (`handoff`, memory only) and the editor opens;
//     test   → POST /api/dashboard/tools/client-agent/test (stored address
//              and secret);
//     edit   → opens the editor.
//   the editor saved (`onSaved`) → GET /api/dashboard/connectors.
// ?asUserId on EVERY request in the admin tenant view. Arriving on
// EDITOR_HASH opens the editor and scrolls to it (`editorRef`).
// No markup, no copy: the caller turns `note` (kinds and keys) into words.

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import type { ClientAgentRefusal, TestWords } from "@/components/bricks/tools/tools-ui";
import { connectorActions, type ToggleResult } from "@/components/connectors/connector-actions";
import type { ConnectorCardView } from "@/lib/connectors/list-view";
import type { ConnectorsPageView } from "@/lib/connectors/types";

export const LEGACY_ID = "legacy";
/** The editor's anchor (ClientAgentBrick's section id), as the door's first step links it. */
export const EDITOR_HASH = "#client-agent";

/** The one line under the legacy card's actions: a test (running or its words) or a refused switch. */
export type ConnectorsNote = { kind: "test"; words: TestWords | "running" } | { kind: "switch"; refused: ClientAgentRefusal | null };

/** Whether a card's actions have a route today ("live") or not yet ("soon"). */
export type CardActionsMode = "live" | "soon";

/** The legacy card's switch, as the page applies it after a successful save. */
export function withLegacyEnabled(page: ConnectorsPageView, enabled: boolean): ConnectorsPageView {
  return {
    ...page,
    connectors: page.connectors.map((c) => (c.id === LEGACY_ID ? { ...c, enabled, state: enabled ? "online" : "off" } : c)),
  };
}

type Actions = Pick<ReturnType<typeof connectorActions>, "toggle" | "refresh">;

/**
 * The legacy card's switch: PUT, then, only after a successful switch ON,
 * the page as the server now reads it (where setup_incomplete matters).
 * `saved` runs right after the PUT (the caller shows the switched state and
 * hands a generated secret to the editor); `reread` runs with the GET's
 * page, and never when the GET fails (the PUT's result stays on screen,
 * nothing new is shown).
 * Switched OFF: no read. Today's server drops a disabled derived card, so a
 * read would show the empty card, which looks like a deletion (VP: never).
 * Follow-up AFTER B7 (not now): once the server sends the derived "off"
 * card, the off path may re-read too.
 */
export async function switchLegacyCard(
  actions: Actions,
  enabled: boolean,
  on: { saved: (r: Extract<ToggleResult, { ok: true }>) => void; reread: (page: ConnectorsPageView) => void },
): Promise<ToggleResult> {
  const r = await actions.toggle(enabled);
  if (!r.ok) return r;
  on.saved(r);
  if (!enabled) return r;
  const fresh = await actions.refresh();
  if (fresh) on.reread(fresh);
  return r;
}

/** Whether a card's actions have a route today: only the derived legacy card's. */
export function cardActionsMode(card: Pick<ConnectorCardView, "id" | "derived">): CardActionsMode {
  return card.derived && card.id === LEGACY_ID ? "live" : "soon";
}

export type UseConnectorsInput = {
  /** The page as the server sent it (lib/connectors/mount.ts). */
  page: ConnectorsPageView;
  /** Admin tenant view: every request carries ?asUserId. */
  asUserId?: string | null;
  /** Tests and captures: start with the editor open. */
  initialEditorOpen?: boolean;
};

export type UseConnectors = {
  /** The page to draw: the server's, then the switched state or the server's re-read. */
  page: ConnectorsPageView;
  /** A switch is being saved (and, when ON, re-read): the legacy card's actions wait. */
  busy: boolean;
  /** The legacy card's one line, as kinds and keys (null: nothing to say). */
  note: ConnectorsNote | null;
  /** Whether the "Votre agent IA" editor is shown. */
  editorOpen: boolean;
  /** A new value = remount the editor (it re-reads the setting after the switch wrote it). */
  editorKey: number;
  /** The secret the card's switch got back (once), for the editor's one-time box. Memory only. */
  handoff: string | null;
  /** Attach to the editor's container: it is scrolled into view when opened. */
  editorRef: RefObject<HTMLDivElement | null>;
  /** "live" (the legacy card) or "soon" (no route yet). */
  cardMode: (card: Pick<ConnectorCardView, "id" | "derived">) => CardActionsMode;
  /** A card's switch. Only the legacy card's has a route; ignored while busy. */
  toggle: (id: string, enabled: boolean) => Promise<void>;
  /** A card's "Tester". Only the legacy card's has a route. */
  test: (id: string) => Promise<void>;
  /** A card's "Modifier": the legacy card opens the editor. */
  edit: (id: string) => void;
  /** Opens the editor and scrolls to it (the empty card's "Commencer", the hash). */
  openEditor: () => void;
  /** Closes the editor and forgets the handed-off secret. */
  closeEditor: () => void;
  /** For the editor's onSaved: the page as the server now reads it. */
  onSaved: () => void;
};

export function useConnectors({ page: initial, asUserId = null, initialEditorOpen = false }: UseConnectorsInput): UseConnectors {
  const actions = useMemo(() => connectorActions((url, init) => fetch(url, init), asUserId), [asUserId]);
  const [page, setPage] = useState(initial);
  const [editorOpen, setEditorOpen] = useState(initialEditorOpen);
  // A new key remounts the editor: it re-reads the setting after the card's switch wrote it.
  const [editorKey, setEditorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ConnectorsNote | null>(null);
  const [scrollToEditor, setScrollToEditor] = useState(false);
  // The secret the card's switch got back (once): handed to the editor, then forgotten.
  const [handoff, setHandoff] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  const openEditor = () => {
    setEditorOpen(true);
    setScrollToEditor(true);
  };

  // Arriving on the editor's anchor (the connect door's first step) opens it.
  useEffect(() => {
    if (window.location.hash !== EDITOR_HASH) return;
    const id = window.setTimeout(() => {
      setEditorOpen(true);
      setScrollToEditor(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!scrollToEditor || !editorOpen) return;
    editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    const id = window.setTimeout(() => setScrollToEditor(false), 0);
    return () => window.clearTimeout(id);
  }, [scrollToEditor, editorOpen]);

  const toggle = async (id: string, enabled: boolean) => {
    if (id !== LEGACY_ID || busy) return;
    setBusy(true);
    setNote(null);
    // The switch stays disabled until the re-read is back: no older answer
    // can overwrite a newer switch.
    const result = await switchLegacyCard(actions, enabled, {
      saved: (r) => {
        // The switched state: kept when OFF; when ON, while the server is re-read (and if that read fails).
        setPage((p) => withLegacyEnabled(p, enabled));
        setHandoff(r.generated);
        setEditorKey((k) => k + 1);
        // A generated secret is shown once, in the editor's box: open it there.
        if (r.generated) openEditor();
      },
      reread: setPage,
    });
    setBusy(false);
    if (!result.ok) setNote({ kind: "switch", refused: result.refused });
  };

  const test = async (id: string) => {
    if (id !== LEGACY_ID) return;
    setNote({ kind: "test", words: "running" });
    setNote({ kind: "test", words: await actions.test() });
  };

  const edit = (id: string) => {
    if (id === LEGACY_ID) openEditor();
  };

  const closeEditor = () => {
    setEditorOpen(false);
    setHandoff(null);
  };

  // After the editor saved: the page as the server now reads it (the setting
  // may have become, or stopped being, the derived card).
  const onSaved = () => {
    void actions.refresh().then((p) => {
      if (p) setPage(p);
    });
  };

  return { page, busy, note, editorOpen, editorKey, handoff, editorRef, cardMode: cardActionsMode, toggle, test, edit, openEditor, closeEditor, onSaved };
}
