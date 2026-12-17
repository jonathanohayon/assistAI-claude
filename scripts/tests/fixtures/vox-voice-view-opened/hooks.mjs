// Module hooks for scripts/tests/vox-voice-view-opened.test.ts ONLY (imported
// by that test before any other module):
//   - lib/voice/style-opened → the double next to this file
//     (style-opened-stub.mjs), each redirect counted on
//     globalThis.__viewOpenedHooked;
//   - @/auth → the session double (campaigns-plan-gate/mock-auth.ts): the
//     page wiring imports it, the test never signs in.
import { registerHooks } from "node:module";

const STUB = new URL("./style-opened-stub.mjs", import.meta.url).href;
const AUTH = new URL("../campaigns-plan-gate/mock-auth.ts", import.meta.url).href;
globalThis.__viewOpenedHooked = 0;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/voice/style-opened" || /\/lib\/voice\/style-opened(\.ts)?$/.test(specifier)) {
      globalThis.__viewOpenedHooked += 1;
      return { url: STUB, shortCircuit: true };
    }
    if (specifier === "@/auth") return { url: AUTH, shortCircuit: true };
    return next(specifier, context);
  },
});
