import { isSampleAgentUrl, SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, type SampleQuestionId } from "@/lib/sample-agent";

// Task C (the default sample agent): whether it is LIVE. A CODE constant, not
// an env switch (Jonathan: nothing UI-facing is switched off in prod by env).
// The route shipped first (app/api/public/sample-agent/route.ts); the PR that
// added the wizard's sample button flipped this to true
// (scripts/tests/sample-agent.test.ts: live ⇒ the route exists). Read by the
// address InfoTip's sample line (compte/agent-tips.ts, via render.tsx), by
// /aide/demarrer's Path 1 (aide/demarrer/StartGuide.tsx) and by the wizard's
// sample button (compte/render.tsx → AgentWizard's `sampleAgent`).
export const VOX_SAMPLE_AGENT_LIVE: boolean = true;

/** The sample agent's address (served by our main site), for the FE. */
export { isSampleAgentUrl, SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, type SampleQuestionId };

/**
 * The try card's preset question chips, in order (VP 21/12: a budget, milk
 * drinks, a good espresso). Their words are SAMPLE_QUESTIONS[language][id],
 * never typed here.
 */
export const TRY_QUESTION_IDS = ["budget", "milk", "espresso"] as const satisfies readonly SampleQuestionId[];

/**
 * What the try card shows of a PUBLISHED demo (lib/demo-agent): its own questions, and its name when it fits.
 * `label` null = no name to show (too long for a phone, or not known after a publish): « Agent de démo ».
 * No TryDemo at all = nothing published: the coffee shop's chip and TRY_QUESTION_IDS.
 */
export type TryChip = { id: string; text: string };
export type TryDemo = { label: string | null; questions: TryChip[] };

/** The chips of the card, in order: the published demo's, else the coffee shop's. */
export function tryChips(demo: TryDemo | null, locale: "fr" | "en"): TryChip[] {
  return demo ? demo.questions : TRY_QUESTION_IDS.map((id) => ({ id, text: SAMPLE_QUESTIONS[locale][id] }));
}

/**
 * The editor's « Utiliser l'agent de démo »: fills the address through the
 * store's own setter, so the form state is exactly the one typing it gives.
 */
export function fillSampleAgent(setUrl: (url: string) => void): void {
  setUrl(SAMPLE_AGENT_URL);
}
