// Module hooks for scripts/tests/connector-numbers-db.test.ts ONLY (loaded
// with `tsx --import`). They swap modules for test doubles, by specifier,
// everywhere in the app graph:
//   @/auth               → a session the test sets
//   @/lib/twilio-numbers → a FAKE Twilio (records calls, never a request)
//   @/lib/livekit-sip    → a FAKE LiveKit trunk (records calls, never a request)
//   @/lib/tools/client-agent-test → the connectors-write test double (records
//                          the test call, never reaches a URL)
// The real provider module (lib/phone/twilio-provider.ts) runs unchanged on
// top of the fakes: CONNECTOR_NUMBERS=on exercises the real path.
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = {
  "@/auth": new URL("../campaigns-plan-gate/mock-auth.ts", import.meta.url).href,
  "@/lib/twilio-numbers": here("./fake-twilio-numbers.ts"),
  "@/lib/twilio-number-countries": here("./fake-twilio-number-countries.ts"),
  "@/lib/livekit-sip": here("./fake-livekit-sip.ts"),
  "@/lib/tools/client-agent-test": new URL("../connectors-write/mock-client-agent-test.ts", import.meta.url).href,
};
globalThis.__campgateHooks = true;
globalThis.__connectorNumbersHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
