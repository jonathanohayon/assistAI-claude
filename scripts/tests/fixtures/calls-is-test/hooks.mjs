// Module hooks for scripts/tests/calls-is-test-db.test.ts ONLY (loaded with
// `tsx --import`). Swaps ONE module for a test double, by specifier,
// everywhere in the app graph:
//   @/auth → a session the test sets (globalThis.__campgateSession)
import { registerHooks } from "node:module";

const MAP = {
  "@/auth": new URL("../campaigns-plan-gate/mock-auth.ts", import.meta.url).href,
};
globalThis.__callsIsTestHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
