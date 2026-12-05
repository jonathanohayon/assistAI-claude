// Module hooks for scripts/tests/delete-account-numbers-db.test.ts ONLY
// (loaded with `tsx --import`). They swap modules for test doubles, by
// specifier, everywhere in the app graph:
//   @/auth               → a session the test sets, a signOut that records
//   @/lib/twilio-numbers → the FAKE Twilio of the connector-numbers suite
//                          (records calls, can fail, never a request)
//   @/lib/livekit-sip    → the FAKE LiveKit trunk of the same suite
// The real provider module (lib/phone/twilio-provider.ts) runs unchanged on
// top of the fakes: CONNECTOR_NUMBERS=on exercises the real path.
import { registerHooks } from "node:module";

const MAP = {
  "@/auth": new URL("./mock-auth.ts", import.meta.url).href,
  "@/lib/twilio-numbers": new URL("../connector-numbers/fake-twilio-numbers.ts", import.meta.url).href,
  "@/lib/livekit-sip": new URL("../connector-numbers/fake-livekit-sip.ts", import.meta.url).href,
  "@/lib/tools/client-agent-test": new URL("../connectors-write/mock-client-agent-test.ts", import.meta.url).href,
};
globalThis.__delacctHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
