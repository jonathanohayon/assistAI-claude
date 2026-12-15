// Test fake of the two store bindings (lib/connectors/client/use-connector-editor.ts and
// use-wizard.ts), installed by scripts/tests/vox-app-shell-rail-refresh.test.ts through
// Module._resolveFilename: each records the input its component passed (the call site's
// handlers, e.g. onChanged) and returns the REAL store's state, no network (every request
// answers 500). Mock data only.
import { createConnectorEditor, type ConnectorEditorInput } from "../../../lib/connectors/client/connector-editor-store";
import { createWizard, type WizardInput } from "../../../lib/connectors/client/wizard-store";

type Fetch = ConnectorEditorInput["fetchImpl"];
const NO_NETWORK: Fetch = async () => new Response("{}", { status: 500 });

/** The last inputs the components passed (reset by the test between renders). */
export const captured: { editor: (Omit<ConnectorEditorInput, "fetchImpl"> & { fetchImpl?: Fetch }) | null; wizard: (Omit<WizardInput, "fetchImpl"> & { fetchImpl?: Fetch }) | null } = {
  editor: null,
  wizard: null,
};

export function useConnectorEditor(input: Omit<ConnectorEditorInput, "fetchImpl"> & { fetchImpl?: Fetch }) {
  captured.editor = input;
  const store = createConnectorEditor({ ...input, fetchImpl: input.fetchImpl ?? NO_NETWORK });
  return { ...store.get(), ...store };
}

export function useWizard(input: Omit<WizardInput, "fetchImpl"> & { fetchImpl?: Fetch }) {
  captured.wizard = input;
  const store = createWizard({ ...input, fetchImpl: input.fetchImpl ?? NO_NETWORK });
  return { ...store.get(), ...store };
}
