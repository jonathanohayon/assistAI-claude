"use client";

// The React binding of ./connector-editor-store.ts (one connector's
// settings, B4 routes): the store is made once per mount, the component
// re-renders on each change. All the rules live in the store.
import { useEffect, useState, useSyncExternalStore } from "react";

import { createConnectorEditor, type ConnectorEditorInput, type ConnectorEditorState } from "./connector-editor-store";
import type { FetchLike } from "./connector-requests";

export { draftOf, draftProblem, patchBodyOf, type ConnectorDraft, type EditableConnector, type EditorStatus } from "./connector-editor-store";

export type UseConnectorEditorInput = Omit<ConnectorEditorInput, "fetchImpl"> & { fetchImpl?: FetchLike };

export function useConnectorEditor({ connector, writable, fetchImpl, onConverted, onDeleted, onChanged, saved }: UseConnectorEditorInput) {
  const [store] = useState(() => createConnectorEditor({ connector, writable, fetchImpl: fetchImpl ?? ((u, i) => fetch(u, i)), onConverted, onDeleted, onChanged, saved }));
  // The latest callbacks, without remaking the store.
  useEffect(() => store.setHandlers({ onConverted, onDeleted, onChanged }), [store, onConverted, onDeleted, onChanged]);
  const state: ConnectorEditorState = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { ...state, ...store };
}

export type UseConnectorEditor = ReturnType<typeof useConnectorEditor>;
