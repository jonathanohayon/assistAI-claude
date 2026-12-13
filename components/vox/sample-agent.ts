// Task C (the default sample agent): whether it is LIVE. A CODE constant, not
// an env switch (Jonathan: nothing UI-facing is switched off in prod by env).
// false until the sample-agent route lands; C's PR flips it. Read by the
// address InfoTip's sample line (compte/agent-tips.ts, via render.tsx) and by
// /aide/demarrer's Path 1 (aide/demarrer/StartGuide.tsx).
export const VOX_SAMPLE_AGENT_LIVE: boolean = false;
