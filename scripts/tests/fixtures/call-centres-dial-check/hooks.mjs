// Module hooks for scripts/tests/call-centres-dial-check-db.test.ts ONLY
// (loaded with `tsx --import`): those of the lock-order suite, and
//   @/lib/campaigns/dial → records the dial, never reaches a provider
import { registerHooks } from "node:module";

import "../lock-order/hooks.mjs";

const dial = new URL("../campaigns-plan-gate/mock-dial.ts", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "@/lib/campaigns/dial" ? { url: dial, shortCircuit: true } : next(specifier, context);
  },
});
