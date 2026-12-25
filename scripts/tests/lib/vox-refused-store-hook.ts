// Test fake of lib/connectors/client/use-connector-editor.ts (installed through Module._resolveFilename): the REAL
// store's state with the address typed and the refusal the test sets. No network. Mock data only.
import { createConnectorEditor, type ConnectorEditorInput, type EditorAction, type EditorStatus } from "../../../lib/connectors/client/connector-editor-store";

export const shown: { url: string; status: EditorStatus; at?: EditorAction } = { url: "", status: null };

export function useConnectorEditor(input: Omit<ConnectorEditorInput, "fetchImpl">) {
  const store = createConnectorEditor({ ...input, fetchImpl: async () => new Response("{}", { status: 500 }) });
  store.setUrl(shown.url);
  return { ...store.get(), ...store, status: shown.status, statusAt: shown.at ?? "save" };
}
