// Module hooks for scripts/tests/site8-admin-db.test.ts ONLY (loaded with
// `tsx --import`). They swap, by specifier, everywhere in the app graph:
//   @/auth   → a session the test sets (campaigns-plan-gate double)
//   resend   → records every e-mail (from, to, subject, text, html), never sends
//   next-intl/server → getTranslations over messages/*.json (the production
//              translator, outside a React Server Components runtime; the
//              hyp-orders double)
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  resend: here("./mock-resend.ts"),
  "next-intl/server": here("../hyp-orders/mock-next-intl-server.ts"),
};
globalThis.__site8Hooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
