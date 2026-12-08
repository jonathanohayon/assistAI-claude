// Module hooks for scripts/tests/persona-voice-config-db.test.ts ONLY (loaded
// with `tsx --import`). They swap three modules for test doubles, by
// specifier, everywhere in the app graph:
//   @/auth                       → a session the test sets (the campaigns-plan-gate double)
//   @/lib/phone/twilio-provider  → a mock number provider: never reaches Twilio / LiveKit
//   resend                       → records every e-mail on the spy timeline, never sends
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": here("../campaigns-plan-gate/mock-auth.ts"),
  "@/lib/phone/twilio-provider": here("./mock-twilio-provider.ts"),
  resend: here("./mock-resend.ts"),
};
globalThis.__campgateHooks = true;
globalThis.__personaVoiceConfigHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
