// Module hooks for scripts/tests/vox-reception-routes-db.test.ts ONLY (loaded
// with `tsx --import`). They swap the side-effect modules of the five
// reception-only routes for recorders, by specifier, everywhere in the app
// graph; nothing reaches OpenAI, a crawled site, WhatsApp, LiveKit / Twilio
// or a client's agent URL:
//   @/auth                          → the session the test sets
//   @/lib/greeting-warm             → records the greeting render (config PUT)
//   @/lib/knowledge/learn           → records the crawl + OpenAI scan (scan-website)
//   @/lib/whatsapp                  → records the send, always "configured" (whatsapp-test)
//   @/lib/campaigns/dial            → records the call-me dial (call-me)
//   @/lib/tools/client-agent-test   → records the client-agent POST (client-agent/test)
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  "@/lib/greeting-warm": here("./mock-greeting-warm.ts"),
  "@/lib/knowledge/learn": here("./mock-learn.ts"),
  "@/lib/whatsapp": here("./mock-whatsapp.ts"),
  "@/lib/campaigns/dial": here("./mock-dial.ts"),
  "@/lib/tools/client-agent-test": here("./mock-client-agent-test.ts"),
};
globalThis.__voxRoutesHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
