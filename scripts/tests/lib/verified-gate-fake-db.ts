// Stands in for lib/db/index.ts under scripts/tests/verified-gate-routes.test.ts:
// ANY use of the database throws and is counted (globalThis.__vgDbTouches).
// An unverified write must be refused before the database is touched; a
// verified one goes past the gate and then stops here (a throw = past the gate).
import * as schema from "../../../lib/db/schema";

const g = globalThis as { __vgDbTouches?: number };
export class DbTouched extends Error {}

export const db = new Proxy({} as Record<string, unknown>, {
  get(_t, prop) {
    if (prop === "then") return undefined;
    g.__vgDbTouches = (g.__vgDbTouches ?? 0) + 1;
    throw new DbTouched(`database touched (${String(prop)})`);
  },
});
export { schema };
