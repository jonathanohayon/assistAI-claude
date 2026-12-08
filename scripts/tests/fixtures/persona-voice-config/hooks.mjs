// Module hooks for scripts/tests/persona-voice-config-db.test.ts ONLY (loaded
// with `tsx --import`). They swap four modules for test doubles, by
// specifier, everywhere in the app graph:
//   @/auth                       → a session the test sets (the campaigns-plan-gate double)
//   @/lib/phone/twilio-provider  → a mock number provider: never reaches Twilio / LiveKit
//   resend                       → records every e-mail on the spy timeline, never sends
//   next-intl/server             → getTranslations over messages/*.json (the hyp-orders double).
//                                  Outside Next, node resolves next-intl/server WITHOUT the
//                                  "react-server" condition, i.e. to server.react-client.js,
//                                  whose getTranslations throws "not supported in Client
//                                  Components"; Next compiles route handlers WITH that
//                                  condition (server.react-server.js), so prod is unaffected.
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  "@/lib/phone/twilio-provider": here("./mock-twilio-provider.ts"),
  resend: here("./mock-resend.ts"),
  "next-intl/server": here("../hyp-orders/mock-next-intl-server.ts"),
};
globalThis.__campgateHooks = true;
globalThis.__personaVoiceConfigHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
