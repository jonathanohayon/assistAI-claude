// Test fake of lib/connectors/client/use-wizard.ts (installed by
// ./vox-wizard-step-harness.ts): the REAL store (createWizard), no network
// (every request answers 500), and an optional step to draw. "test" walks a
// resumed wizard back from step 3 to step 2 (the store's own back()), so a
// static render can draw step 2. Mock data only.
import { createWizard, type DetailsProblem, type WizardInput } from "../../../lib/connectors/client/wizard-store";

let drawStep: "test" | null = null;
let drawProblem: DetailsProblem | null = null;
/** A details problem the next renders draw (e.g. the create's 409 trial_limit); null = the store's own. */
export function setFakeWizardProblem(problem: DetailsProblem | null): void {
  drawProblem = problem;
}
/** The step the next renders draw ("test" = step 2, from a resumed wizard); null = the store's own first step. */
export function setFakeWizardStep(step: "test" | null): void {
  drawStep = step;
}

export function useWizard(input: Omit<WizardInput, "fetchImpl"> & { fetchImpl?: WizardInput["fetchImpl"] }) {
  const store = createWizard({ ...input, fetchImpl: input.fetchImpl ?? (async () => new Response("{}", { status: 500 })) });
  if (drawStep === "test" && store.get().step === "number") store.back();
  return { ...store.get(), ...(drawProblem ? { problem: drawProblem } : {}), ...store };
}
