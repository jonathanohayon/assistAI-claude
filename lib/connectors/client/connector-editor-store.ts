// Headless state for ONE connector's settings (B4 routes,
// ./connector-requests.ts), framework-free so the tests drive it without a
// DOM; ./use-connector-editor.ts is the React binding. The draft and its
// dirty state, save, the on/off switch, the secret (regenerate only after a
// confirmation, then the new value ONCE, memory only), the soft delete
// (confirmation first) and the test. No markup, no copy: kinds only.
//
//   `writable` = the server's word (CONNECTORS_WRITE for this session, read
//   on the server, handed over as a boolean). false → every action is a
//   no-op HERE, whatever the markup does: no request is ever sent.
//   The derived legacy card (id "legacy"): every write carries
//   acknowledgeLegacyConversion (the caller shows the notice first); the
//   answer's connector (the new row) replaces it, so the next write targets
//   the row, and `onConverted` gets its id.
//   The address is never read back (no read route returns it): draft.url ""
//   = keep the stored one; a non-empty value replaces it.

import type { ConnectorMode, ConnectorView } from "../types";
import { CONNECTOR_NAME_MAX } from "../validate";
import {
  connectorRequests,
  type ConnectorPatchBody,
  type ConnectorRefusal,
  type FetchLike,
  type PatchResult,
  type TestState,
  testAfterChange,
  voidsTest,
} from "./connector-requests";

/** What the editor needs of a connector (never its secret, never the admin's number label). */
export type EditableConnector = Pick<
  ConnectorView,
  "id" | "name" | "avatar" | "mode" | "enabled" | "derived" | "secretSet" | "state" | "setupIssue" | "lastTestAt" | "lastTestOk"
>;

/** `avatar`: null = none (the initial shows). */
export type ConnectorDraft = { name: string; avatar: string | null; url: string; mode: ConnectorMode; voiceId: string };

/**
 * V6: `saved` = what the server read back (B7's GET [id]: the customer's own
 * saved address; #483's voiceChoice.current). Absent → "" (an empty address
 * field keeps the stored one; no voice picked).
 */
export const draftOf = (c: Pick<EditableConnector, "name" | "avatar" | "mode">, saved: { url?: string; voiceId?: string } = {}): ConnectorDraft => ({
  name: c.name,
  avatar: c.avatar ?? null,
  url: saved.url ?? "",
  mode: c.mode,
  voiceId: saved.voiceId ?? "",
});

/** The client-side check before a save (the server checks again). */
export type DraftProblem = "name";

export function draftProblem(d: ConnectorDraft, derived: boolean): DraftProblem | null {
  const n = d.name.trim();
  // The derived card's name is "" (the localized default): it may stay empty.
  if (n === "" && derived) return null;
  return n === "" || n.length > CONNECTOR_NAME_MAX ? "name" : null;
}

/** Only what changed; null = nothing to send. `url` "" or unchanged = kept (never sent). */
export function patchBodyOf(base: ConnectorDraft, d: ConnectorDraft, derived: boolean): ConnectorPatchBody | null {
  const body: ConnectorPatchBody = {};
  if (d.name.trim() !== base.name.trim() && d.name.trim() !== "") body.name = d.name.trim();
  if (d.avatar !== base.avatar) body.avatar = d.avatar;
  if (d.url.trim() !== "" && d.url.trim() !== base.url.trim()) body.url = d.url.trim();
  if (d.mode !== base.mode) body.mode = d.mode;
  // The voice: the picked option's id (#483), only when it changed.
  if (d.voiceId !== "" && d.voiceId !== base.voiceId) body.voiceConfig = { voiceId: d.voiceId };
  if (!Object.keys(body).length) return null;
  return derived ? { ...body, acknowledgeLegacyConversion: true } : body;
}

export type EditorStatus = { kind: "saved" } | { kind: "refused"; refused: ConnectorRefusal | DraftProblem } | null;

/** The button pressed last: its answer (`status`) shows beside it, not at the other end of the page. */
export type EditorAction = "save" | "switch" | "secret" | "delete";

export type ConnectorEditorState = {
  connector: EditableConnector;
  base: ConnectorDraft;
  draft: ConnectorDraft;
  dirty: boolean;
  busy: boolean;
  status: EditorStatus;
  statusAt: EditorAction;
  confirmingRegenerate: boolean;
  confirmingDelete: boolean;
  /** The new secret, shown ONCE (the caller's SecretField "revealed"). Memory only. */
  revealed: string | null;
  /** "mode_changed": the mode was saved after a finished test (its time is dropped). */
  test: TestState;
  /** Set after a successful soft delete. */
  deleted: boolean;
  /** The draft was put back on arrival (input `restore`) and is still unsaved. */
  restored: boolean;
};

export type ConnectorEditorInput = {
  connector: EditableConnector;
  writable: boolean;
  fetchImpl: FetchLike;
  /** The legacy card became a real row: its new id. */
  onConverted?: (id: string) => void;
  /** After a successful soft delete, with the server's word on the number. */
  onDeleted?: (numberKept: boolean | undefined) => void;
  /**
   * After EVERY successful write (a save: name / address / role / voice; on / off; the secret;
   * the delete; a test the server stored): the app shell's rail re-reads (components/vox/rail-refresh.ts).
   * Never after a refusal.
   */
  onChanged?: () => void;
  /** V6: what the server read back (B7's saved address, #483's current voice). */
  saved?: { url?: string; voiceId?: string };
  /** A draft typed over this same saved version, before the visitor left the page: put back, still unsaved. */
  restore?: ConnectorDraft | null;
};

export type ConnectorEditorHandlers = Pick<ConnectorEditorInput, "onConverted" | "onDeleted" | "onChanged">;

export function createConnectorEditor({ connector, writable, fetchImpl, saved, restore, ...initialHandlers }: ConnectorEditorInput) {
  const req = connectorRequests(fetchImpl);
  let handlers: ConnectorEditorHandlers = initialHandlers;
  let state: ConnectorEditorState = {
    connector,
    base: draftOf(connector, saved),
    draft: draftOf(connector, saved),
    dirty: false,
    busy: false,
    status: null,
    statusAt: "save",
    confirmingRegenerate: false,
    confirmingDelete: false,
    revealed: null,
    test: null,
    deleted: false,
    restored: false,
  };
  /** Counts the changes that void a test: a test started before one is dropped when it lands. */
  let tested = 0;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<ConnectorEditorState>) => {
    const next = { ...state, ...patch };
    next.dirty =
      next.draft.name !== next.base.name ||
      next.draft.avatar !== next.base.avatar ||
      (next.draft.url.trim() !== "" && next.draft.url.trim() !== next.base.url.trim()) ||
      next.draft.mode !== next.base.mode ||
      (next.draft.voiceId !== "" && next.draft.voiceId !== next.base.voiceId);
    if (!next.dirty) next.restored = false;
    state = next;
    listeners.forEach((l) => l());
  };
  const ack = (b: ConnectorPatchBody): ConnectorPatchBody => (state.connector.derived ? { ...b, acknowledgeLegacyConversion: true } : b);

  /** One PATCH; the answer's connector becomes the editor's. */
  const send = async (body: ConnectorPatchBody): Promise<PatchResult> => {
    const r = await req.patch(state.connector.id, body);
    if (r.ok) {
      // Another address, mode or secret voids the last test: the server clears it, the page never shows the old one.
      const voided = voidsTest(body);
      if (voided) tested++;
      const connector = r.connector ?? state.connector;
      if (r.connector || voided) set({ connector: voided ? { ...connector, lastTestAt: null, lastTestOk: null } : connector, test: testAfterChange(state.test, body) });
      if (r.convertedId) handlers.onConverted?.(r.convertedId);
      handlers.onChanged?.();
    }
    return r;
  };
  if (writable && restore) set({ draft: restore, restored: true });
  const change = (patch: Partial<ConnectorDraft>) => set({ draft: { ...state.draft, ...patch }, status: null });

  const confirmRegenerate = async () => {
    set({ confirmingRegenerate: false });
    if (!writable || state.busy) return;
    set({ busy: true, status: null, statusAt: "secret" });
    const r = await send(ack({ rotateSecret: true }));
    if (!r.ok) return set({ busy: false, status: { kind: "refused", refused: r.refused } });
    set({ busy: false, revealed: r.generatedSecret });
  };

  return {
    get: () => state,
    /** The latest callbacks (a React caller passes new closures on each render). */
    setHandlers: (h: ConnectorEditorHandlers) => {
      handlers = h;
    },
    /**
     * The state the server computed (../state.ts, the one rule), as the page's re-read after a write brings it: a stored
     * test can move it, and its answer does not carry it. A read older than the on / off switch on screen is left out:
     * the switch's own re-read follows. Nothing typed is touched.
     */
    adoptState: (server: Pick<EditableConnector, "enabled" | "state">) => {
      const mine = state.connector;
      if (server.enabled !== mine.enabled || server.state === mine.state) return;
      set({ connector: { ...mine, state: server.state } });
    },
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    /** Back to the saved values. */
    discard() {
      if (!state.busy) set({ draft: state.base, status: null });
    },
    setName: (name: string) => change({ name }),
    setAvatar: (avatar: string | null) => change({ avatar }),
    setUrl: (url: string) => change({ url }),
    setMode: (mode: ConnectorMode) => change({ mode }),
    setVoice: (voiceId: string) => change({ voiceId }),
    async save() {
      if (!writable || state.busy) return;
      const problem = draftProblem(state.draft, state.connector.derived);
      if (problem) return set({ status: { kind: "refused", refused: problem }, statusAt: "save" });
      const body = patchBodyOf(state.base, state.draft, state.connector.derived);
      if (!body) return;
      const sent = state.draft;
      set({ busy: true, status: null, statusAt: "save" });
      const r = await send(body);
      if (!r.ok) return set({ busy: false, status: { kind: "refused", refused: r.refused } });
      // What was SENT becomes the base (the address stays shown); a field changed while the save ran keeps its new
      // value and stays unsaved.
      const next: ConnectorDraft = { ...sent, url: sent.url.trim(), name: r.connector?.name ?? sent.name, mode: r.connector?.mode ?? sent.mode };
      const typed = state.draft;
      const keep = <K extends keyof ConnectorDraft>(k: K): ConnectorDraft[K] => (typed[k] === sent[k] ? next[k] : typed[k]);
      const draft: ConnectorDraft = { name: keep("name"), avatar: keep("avatar"), url: keep("url"), mode: keep("mode"), voiceId: keep("voiceId") };
      // « Saved » only when all of it is (as any other change clears it).
      set({ busy: false, base: next, draft, status: patchBodyOf(next, draft, state.connector.derived) ? null : { kind: "saved" } });
    },
    async setEnabled(enabled: boolean) {
      if (!writable || state.busy) return;
      set({ busy: true, status: null, statusAt: "switch" });
      const r = await send(ack({ enabled }));
      set({ busy: false, status: r.ok ? null : { kind: "refused", refused: r.refused } });
    },
    /**
     * "Régénérer" (a secret is set): never acts at once; the caller shows the
     * warning and confirmRegenerate acts. "Générer" (none set): no old secret
     * to break, so it acts at once.
     */
    requestSecret() {
      if (!writable) return;
      if (state.connector.secretSet) set({ confirmingRegenerate: true });
      else void confirmRegenerate();
    },
    cancelRegenerate: () => set({ confirmingRegenerate: false }),
    confirmRegenerate,
    askDelete() {
      if (writable && !state.connector.derived) set({ confirmingDelete: true });
    },
    cancelDelete: () => set({ confirmingDelete: false }),
    async confirmDelete() {
      set({ confirmingDelete: false });
      if (!writable || state.busy || state.connector.derived) return;
      set({ busy: true, status: null, statusAt: "delete" });
      const r = await req.remove(state.connector.id);
      if (!r.ok) return set({ busy: false, status: { kind: "refused", refused: r.refused } });
      set({ busy: false, deleted: true });
      handlers.onDeleted?.(r.numberKept);
      handlers.onChanged?.();
    },
    async runTest(language?: string) {
      if (!writable || state.test === "running") return;
      set({ test: "running" });
      const mine = tested;
      const r = await req.testRecorded(state.connector.id, language);
      // The address, the mode or the secret changed meanwhile: this answer is about the old one.
      if (mine !== tested) return;
      // The stored result updates the "Dernier test" row at once (no reload).
      set({ test: r.outcome, ...(r.stored ? { connector: { ...state.connector, ...r.stored } } : {}) });
      // A stored result can move the agent's state (online / unreachable): the rail's mark follows.
      if (r.stored) handlers.onChanged?.();
    },
  };
}

export type ConnectorEditor = ReturnType<typeof createConnectorEditor>;
