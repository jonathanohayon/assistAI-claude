// Module hooks for scripts/tests/display-timezone-db.test.ts ONLY (loaded with
// `tsx --import`): @/auth → a session the test sets (the campaigns-plan-gate
// double, globalThis.__campgateSession); @/lib/google → a calendar in memory, for
// lib/upcoming-bookings.ts only.
import { registerHooks } from "node:module";

const here = (f) => new URL(f, import.meta.url).href;
const MAP = { "@/auth": here("../campaigns-plan-gate/mock-auth.ts") };
globalThis.__displayTzHooks = true;
registerHooks({
  resolve(specifier, context, next) {
    const url = specifier === "@/lib/google" && context.parentURL?.includes("/lib/upcoming-bookings.ts") ? here("./google.ts") : MAP[specifier];
    return url ? { url, shortCircuit: true } : next(specifier, context);
  },
});
