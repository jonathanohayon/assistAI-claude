// Module hooks for scripts/tests/site10-leads-db.test.ts ONLY (loaded with
// `tsx --import`). They swap four modules for test doubles, by specifier,
// everywhere in the app graph:
//   @/auth                → a session the test sets (the campaigns-plan-gate double)
//   @/lib/campaigns/dial  → records every dial, never reaches LiveKit / Twilio
//   resend                → records every e-mail, never sends
//   next-intl/server      → getTranslations over messages/*.json
// HYP is never reached: the test replaces globalThis.fetch (hyp-orders'
// mock-hyp.ts), which refuses any URL that is not the mock HYP host.
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  "@/lib/campaigns/dial": here("../campaigns-plan-gate/mock-dial.ts"),
  resend: here("../hyp-orders/mock-resend.ts"),
  "next-intl/server": here("../hyp-orders/mock-next-intl-server.ts"),
};
globalThis.__campgateHooks = true;
globalThis.__site10Hooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
