// Module hooks for scripts/tests/lock-order-db.test.ts ONLY (loaded with
// `tsx --import`): the doubles of other suites, by specifier, everywhere in
// the app graph.
//   @/auth               → a session the test sets, a signOut that records
//   @/lib/twilio-numbers → the FAKE Twilio (records calls, never a request)
//   @/lib/livekit-sip    → the FAKE LiveKit trunk
//   resend               → records every e-mail, never sends
//   next-intl/server     → getTranslations over messages/*.json
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../delete-account-numbers/mock-auth.ts"),
  "@/lib/twilio-numbers": here("../connector-numbers/fake-twilio-numbers.ts"),
  "@/lib/livekit-sip": here("../connector-numbers/fake-livekit-sip.ts"),
  resend: here("../hyp-orders/mock-resend.ts"),
  "next-intl/server": here("../hyp-orders/mock-next-intl-server.ts"),
};
globalThis.__lockOrderHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
