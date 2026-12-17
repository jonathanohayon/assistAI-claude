// Module hook for scripts/tests/connector-voice-view-opened-default.test.ts
// ONLY (imported by that test before any other module): lib/voice/style-opened
// → the double next to this file (style-opened-stub.mjs). Counts each
// redirect on globalThis.__viewOpenedHooked.
import { registerHooks } from "node:module";

const STUB = new URL("./style-opened-stub.mjs", import.meta.url).href;
globalThis.__viewOpenedHooked = 0;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/voice/style-opened" || /\/lib\/voice\/style-opened(\.ts)?$/.test(specifier)) {
      globalThis.__viewOpenedHooked += 1;
      return { url: STUB, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
