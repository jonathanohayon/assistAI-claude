"use client";

// Headless state for ONE connector's settings (B4 routes,
// ./connector-requests.ts): the draft and its dirty state, save, the on/off
// switch, the secret's regenerate flow (confirm first, then the new value
// ONCE, memory only), the soft delete (confirm first) and the test. No
// markup, no copy: the caller turns kinds into words. Any site can draw its
// own editor over it (the vox customer space does, V5).
//
//   `writable` = the server's word (CONNECTORS_WRITE for this session, read
//   on the server and handed over as a boolean). false → every action is a
//   no-op here too, whatever the markup does.
//   The derived legacy card (id "legacy"): every write carries
//   acknowledgeLegacyConversion (the caller shows the notice first); the
//   server answers with the new row's id (`convertedId`), handed to
//   `onConverted`.
//   The address is never read back (the read routes do not return it):
//   draft.url "" = keep the stored one; a non-empty value replaces it.

import { useMemo, useState } from "react";

import type { ConnectorMode, ConnectorView } from "../types";
import { CONNECTOR_NAME_MAX } from "../validate";
import {
  connectorRequests,
  type ConnectorPatchBody,
  type ConnectorRefusal,
  type FetchLike,
  type TestOutcome,
} from "./connector-requests";

/** What the editor needs of a connector (never its secret, never the admin's number label). */
export type EditableConnector = Pick<
  ConnectorView,
  "id" | "name" | "mode" | "enabled" | "derived" | "secretSet" | "state" | "setupIssue" | "lastTestAt" | "lastTestOk"
>;

export type ConnectorDraft = { name: string; url: string; mode: ConnectorMode };

export const draftOf = (c: Pick<EditableConnector, "name" | "mode">): ConnectorDraft => ({ name: c.name, url: "", mode: c.mode });

/** The client-side check before a save (the server checks again). */
export type DraftProblem = "name";

export function draftProblem(d: ConnectorDraft, derived: boolean): DraftProblem | null {
  const n = d.name.trim();
  // The derived card's name is "" (the localized default): it may stay empty.
  if (n === "" && derived) return null;
  return n === "" || n.length > CONNECTOR_NAME_MAX ? "name" : null;
}

/** Only what changed; null = nothing to send. `url` "" = kept (never sent). */
export function patchBodyOf(base: ConnectorDraft, d: ConnectorDraft, derived: boolean): ConnectorPatchBody | null {
  const body: ConnectorPatchBody = {};
  if (d.name.trim() !== base.name.trim() && d.name.trim() !== "") body.name = d.name.trim();
  if (d.url.trim() !== "") body.url = d.url.trim();
  if (d.mode !== base.mode) body.mode = d.mode;
  if (!Object.keys(body).length) return null;
  return derived ? { ...body, acknowledgeLegacyConversion: true } : body;
}

export type EditorStatus =
  | { kind: "saved" }
  | { kind: "refused"; refused: ConnectorRefusal | DraftProblem }
  | null;

export type UseConnectorEditorInput = {
  connector: EditableConnector;
  writable: boolean;
  fetchImpl?: FetchLike;
  /** The legacy card became a real row: its new id. */
  onConverted?: (id: string) => void;
  /** After a successful soft delete, with the server's word on the number. */
  onDeleted?: (numberKept: boolean | undefined) => void;
};

export function useConnectorEditor({ connector: initial, writable, fetchImpl, onConverted, onDeleted }: UseConnectorEditorInput) {
  const req = useMemo(() => connectorRequests(fetchImpl ?? ((u, i) => fetch(u, i))), [fetchImpl]);
  const [connector, setConnector] = useState<EditableConnector>(initial);
  const [base, setBase] = useState<ConnectorDraft>(draftOf(initial));
  const [draft, setDraft] = useState<ConnectorDraft>(draftOf(initial));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<EditorStatus>(null);
  const [confirmingRegenerate, setConfirmingRegenerate] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The new secret: memory only, shown once (the caller's SecretField "revealed").
  const [revealed, setRevealed] = useState<string | null>(null);
  const [test, setTest] = useState<TestOutcome | "running" | null>(null);

  const dirty = draft.name !== base.name || draft.url.trim() !== "" || draft.mode !== base.mode;
  const ack = (b: ConnectorPatchBody): ConnectorPatchBody => (connector.derived ? { ...b, acknowledgeLegacyConversion: true } : b);

  /** One PATCH; the answer becomes the editor's connector. */
  const send = async (body: ConnectorPatchBody) => {
    const r = await req.patch(connector.id, body);
    if (!r.ok) return r;
    if (r.connector) setConnector(r.connector);
    if (r.convertedId) onConverted?.(r.convertedId);
    return r;
  };

  const change = (patch: Partial<ConnectorDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setStatus(null);
  };

  const save = async () => {
    if (!writable || busy) return;
    const problem = draftProblem(draft, connector.derived);
    if (problem) return setStatus({ kind: "refused", refused: problem });
    const body = patchBodyOf(base, draft, connector.derived);
    if (!body) return;
    setBusy(true);
    const r = await send(body);
    setBusy(false);
    if (!r.ok) return setStatus({ kind: "refused", refused: r.refused });
    const next = r.connector ? draftOf(r.connector) : { ...draft, url: "" };
    setBase(next);
    setDraft(next);
    setStatus({ kind: "saved" });
  };

  const setEnabled = async (enabled: boolean) => {
    if (!writable || busy) return;
    setBusy(true);
    setStatus(null);
    const r = await send(ack({ enabled }));
    setBusy(false);
    if (!r.ok) setStatus({ kind: "refused", refused: r.refused });
  };

  const confirmRegenerate = async () => {
    setConfirmingRegenerate(false);
    if (!writable || busy) return;
    setBusy(true);
    setStatus(null);
    const r = await send(ack({ rotateSecret: true }));
    setBusy(false);
    if (!r.ok) return setStatus({ kind: "refused", refused: r.refused });
    setRevealed(r.generatedSecret);
  };

  const confirmDelete = async () => {
    setConfirmingDelete(false);
    if (!writable || busy || connector.derived) return;
    setBusy(true);
    setStatus(null);
    const r = await req.remove(connector.id);
    setBusy(false);
    if (!r.ok) return setStatus({ kind: "refused", refused: r.refused });
    onDeleted?.(r.numberKept);
  };

  const runTest = async (language?: string) => {
    if (!writable || test === "running") return;
    setTest("running");
    setTest(await req.test(connector.id, language));
  };

  return {
    connector,
    draft,
    dirty,
    busy,
    status,
    revealed,
    test,
    confirmingRegenerate,
    confirmingDelete,
    setName: (name: string) => change({ name }),
    setUrl: (url: string) => change({ url }),
    setMode: (mode: ConnectorMode) => change({ mode }),
    save,
    setEnabled,
    /**
     * "Régénérer" (a secret is set): never acts at once, the caller shows the
     * warning first and confirmRegenerate acts. "Générer" (none set): there is
     * no old secret to break, so it acts at once.
     */
    requestSecret: () => {
      if (!writable) return;
      if (connector.secretSet) setConfirmingRegenerate(true);
      else void confirmRegenerate();
    },
    cancelRegenerate: () => setConfirmingRegenerate(false),
    confirmRegenerate,
    askDelete: () => {
      if (writable && !connector.derived) setConfirmingDelete(true);
    },
    cancelDelete: () => setConfirmingDelete(false),
    confirmDelete,
    runTest,
  };
}

export type UseConnectorEditor = ReturnType<typeof useConnectorEditor>;
