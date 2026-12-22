// Module hooks for scripts/tests/site-routes-pending-db.test.ts ONLY (loaded
// with `tsx --import`). They swap modules for test doubles, by specifier,
// everywhere in the app graph:
//   @/auth                   → the session the test sets
//   @/lib/api/site-guard     → the REAL guard, unless the test sets
//                              globalThis.__siteGuardBypass (then it never
//                              refuses: the route's code path before this PR)
//   @/lib/campaigns/dial     → records the dial (no LiveKit / Twilio)
//   @/lib/knowledge/learn    → records the crawl + OpenAI (campaigns/learn)
//   @/lib/campaigns/import   → records the Google Sheet fetch (campaigns import)
//   @/lib/twilio-numbers     → no Twilio: no number available, nothing bought
//   @/lib/phone/provision    → records the purchase, never buys
//   @/lib/greeting-warm      → the REAL warm, its background work recorded
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  "@/lib/api/site-guard": here("./mock-site-guard.ts"),
  "@/lib/campaigns/dial": here("./mock-dial.ts"),
  "@/lib/knowledge/learn": here("./mock-learn.ts"),
  "@/lib/campaigns/import": here("./mock-import.ts"),
  "@/lib/twilio-numbers": here("./mock-twilio-numbers.ts"),
  "@/lib/phone/provision": here("./mock-provision.ts"),
  "@/lib/greeting-warm": here("./mock-greeting-warm.ts"),
};
globalThis.__sitePendingHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
