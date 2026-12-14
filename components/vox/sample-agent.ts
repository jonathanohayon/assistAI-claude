import { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, type SampleQuestionId } from "@/lib/sample-agent";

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
export { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, type SampleQuestionId };

/**
 * Task F: the try card's preset question chips, in order (« horaires, prix,
 * un créneau »). "address" stays API-only (VP). Their words are
 * SAMPLE_QUESTIONS[language][id], never typed here.
 */
export const TRY_QUESTION_IDS = ["hours", "prices", "booking"] as const satisfies readonly SampleQuestionId[];

/**
 * The wizard's « Utiliser l'agent d'exemple »: fills the address through the
 * store's own setter, so the form state is exactly the one typing it gives.
 */
export function fillSampleAgent(setUrl: (url: string) => void): void {
  setUrl(SAMPLE_AGENT_URL);
}

/** The editor's marker: this agent's stored address IS the sample's (exact match). */
export function isSampleAgentUrl(url: string | null | undefined): boolean {
  return url === SAMPLE_AGENT_URL;
}
