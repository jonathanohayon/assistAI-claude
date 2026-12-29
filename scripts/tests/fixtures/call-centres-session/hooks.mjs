// Module hooks for scripts/tests/call-centres-{session,signup,agent}-db.test.ts ONLY (loaded
// with `tsx --import`). The ambient request state is swapped for doubles that
// answer with what the test put there AND count every read:
//   @/auth        → a browser session
//   next/headers  → the headers and cookies of the current request
// The internal call-centres API must read neither.
//   next-intl/server → getTranslations over messages/*.json, for the e-mails
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("./ambient-auth.ts"),
  "next/headers": here("./ambient-headers.ts"),
  "next-intl/server": here("../hyp-orders/mock-next-intl-server.ts"),
};
globalThis.__ccAmbient = { session: null, headers: {}, reads: [] };
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
