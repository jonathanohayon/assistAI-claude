// Task C (the default sample agent): whether it is LIVE. A CODE constant, not
// an env switch (Jonathan: nothing UI-facing is switched off in prod by env).
// The route ships first (app/api/public/sample-agent/route.ts) with this still
// false: Path 1 tells users to click the wizard's sample button, so the PR that
// adds that button flips it (scripts/tests/sample-agent.test.ts: live ⇒ the
// route exists). Read by the address InfoTip's sample line
// (compte/agent-tips.ts, via render.tsx) and by /aide/demarrer's Path 1
// (aide/demarrer/StartGuide.tsx).
export const VOX_SAMPLE_AGENT_LIVE: boolean = false;

/** The sample agent's address (served by our main site), for the FE. */
export { SAMPLE_AGENT_URL } from "@/lib/sample-agent";
