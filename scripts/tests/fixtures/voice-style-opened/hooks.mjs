// Module hooks for scripts/tests/voice-style-opened-db.test.ts ONLY (loaded
// with `tsx --import`): @/auth → a session the test sets (the
// campaigns-plan-gate double, globalThis.__campgateSession).
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = { "@/auth": here("../campaigns-plan-gate/mock-auth.ts") };
globalThis.__voiceStyleOpenedHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
