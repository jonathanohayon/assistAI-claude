// Module hooks for scripts/tests/voice-sample-plans-db.test.ts ONLY (loaded
// with `tsx --import`). They swap two modules for test doubles, by
// specifier, everywhere in the app graph:
//   @/auth → a session the test sets (the campaigns-plan-gate double)
//   ws     → a WebSocket that never connects and counts every attempt (the
//            default engine's sample renderer opens one: none may open)
import { registerHooks } from "node:module";

const MAP = {
  "@/auth": new URL("../campaigns-plan-gate/mock-auth.ts", import.meta.url).href,
  ws: new URL("./mock-ws.ts", import.meta.url).href,
};
globalThis.__voiceSamplePlansHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
