// Production wiring of the public agent test (lib/public-agent-test/handler.ts).
// SERVER-ONLY. Tests never import this file: they inject fakes.
import { publishedDemo } from "@/lib/demo-agent/published";
import { PUBLIC_AGENT_TEST_ALERT, type PublicAgentTestDeps } from "@/lib/public-agent-test/handler";
import { consumeRateLimit } from "@/lib/rate-limit-db";

// The alert ledger keeps it to one per day across instances; this in-process
// throttle keeps a flood of refused requests from claiming the ledger each time.
const THROTTLE_MS = 10 * 60 * 1000;
let lastAttempt = -Infinity;

export const publicAgentTestDeps = (): PublicAgentTestDeps => ({
  env: process.env,
  consume: (args) => consumeRateLimit(args),
  publishedDemo: () => publishedDemo.get(),
  alertGlobalCeiling: async () => {
    const now = Date.now();
    if (now - lastAttempt < THROTTLE_MS) return;
    lastAttempt = now;
    // Lazy import: the senders load only when the ceiling is hit.
    const { alertAdmins } = await import("@/lib/alerts");
    // Fixed text only: nothing from the request (no IP, no URL, no host).
    await alertAdmins({ ...PUBLIC_AGENT_TEST_ALERT });
  },
});
