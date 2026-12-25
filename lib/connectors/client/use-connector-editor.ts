"use client";

// The React binding of ./connector-editor-store.ts (one connector's
// settings, B4 routes): the store is made once per mount, the component
// re-renders on each change. All the rules live in the store.
import { useEffect, useState, useSyncExternalStore } from "react";

import { accountFetch } from "../expected-account";
import { createConnectorEditor, type ConnectorEditorInput, type ConnectorEditorState } from "./connector-editor-store";
import type { FetchLike } from "./connector-requests";

export { draftOf, draftProblem, patchBodyOf, type ConnectorDraft, type EditableConnector, type EditorAction, type EditorStatus } from "./connector-editor-store";

export type UseConnectorEditorInput = Omit<ConnectorEditorInput, "fetchImpl"> & { fetchImpl?: FetchLike; /** The account the page was rendered for (../expected-account.ts). */ accountId?: string | null };

export function useConnectorEditor({ connector, writable, fetchImpl, onConverted, onDeleted, onChanged, saved, restore, accountId }: UseConnectorEditorInput) {
  const [store] = useState(() => createConnectorEditor({ connector, writable, fetchImpl: accountFetch(accountId, fetchImpl), onConverted, onDeleted, onChanged, saved, restore }));
  // The latest callbacks, without remaking the store.
  useEffect(() => store.setHandlers({ onConverted, onDeleted, onChanged }), [store, onConverted, onDeleted, onChanged]);
  // The page was read again (onChanged → the shell's refresh): a new `connector` from the server, for the same mount.
  useEffect(() => store.adoptState(connector), [store, connector]);
  const state: ConnectorEditorState = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { ...state, ...store };
}

export type UseConnectorEditor = ReturnType<typeof useConnectorEditor>;
