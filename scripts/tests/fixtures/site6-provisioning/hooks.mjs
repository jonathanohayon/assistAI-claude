// Module hooks for scripts/tests/site6-provisioning-db.test.ts ONLY (loaded
// with `tsx --import`). They swap, by specifier, everywhere in the app graph:
//   @/auth                 → a session the test sets (campaigns-plan-gate double)
//   @/lib/twilio-numbers   → records every call, never reaches Twilio
//   @/lib/livekit-sip      → records every call, never reaches LiveKit
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  "@/lib/twilio-numbers": here("./mock-twilio-numbers.ts"),
  "@/lib/livekit-sip": here("./mock-livekit-sip.ts"),
};
globalThis.__site6Hooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
