// Swaps the wizard's React binding (@/lib/connectors/client/use-wizard) for
// ./vox-fake-use-wizard.ts, so a static render can draw any step of the REAL
// AgentWizard. Import it FIRST in a test file, before the wizard loads.
import Module from "node:module";
import { join } from "node:path";

const FAKE = join(new URL("../../../", import.meta.url).pathname, "scripts/tests/lib/vox-fake-use-wizard.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolve = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  if (req === "@/lib/connectors/client/use-wizard") return FAKE;
  const file = resolve.call(this, req, ...rest);
  // However the import is written (alias or relative), the binding resolves to this file.
  return /[\\/]lib[\\/]connectors[\\/]client[\\/]use-wizard\.tsx?$/.test(file) ? FAKE : file;
};

export { setFakeWizardProblem, setFakeWizardStep } from "./vox-fake-use-wizard";
