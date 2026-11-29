// Module hooks for scripts/tests/site3-auth-db.test.ts ONLY (loaded with
// `tsx --import`). They swap next/headers, by specifier, everywhere in the
// app graph (auth.ts, next-auth, lib/auth/account-lookup.ts currentSite), for
// a double whose headers() returns the request the test is driving: the
// Auth.js route handlers then run with the real currentSite() → resolveSite.
import { registerHooks } from "node:module";

const MAP = { "next/headers": new URL("./fake-next-headers.ts", import.meta.url).href };
globalThis.__site3AuthHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
