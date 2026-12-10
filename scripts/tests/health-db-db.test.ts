// GET /api/health/db against a REAL Postgres:
//   - the database LIVE → 200 { ok: true }, no-store, nothing else in the body;
//   - the same running route after the database is STOPPED (and the 5-s result
//     reuse has expired) → 503 { ok: false }, answered within the timeout;
//   - started again → 200 again (no state stuck on "down").
// Runs only when HEALTH_DB_DB_URL points at a THROWAWAY Postgres whose data
// dir is HEALTH_DB_PG_DIR (scripts/health-db-db.sh starts one); otherwise
// skipped, so plain `npm test` never touches a DB.

import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

const url = process.env.HEALTH_DB_DB_URL;
const dir = process.env.HEALTH_DB_PG_DIR;
if (!url || !dir) {
  console.log("SKIPPED health-db-db (set HEALTH_DB_DB_URL + HEALTH_DB_PG_DIR to a throwaway Postgres)");
  process.exit(0);
}
process.env.DATABASE_URL = url;
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pgCtl = (...args: string[]) => execFileSync("pg_ctl", ["-D", dir, ...args], { stdio: "ignore" });

async function main() {
  const { GET } = await import("../../app/api/health/db/route");
  const { RESULT_TTL_MS, PING_TIMEOUT_MS } = await import("../../lib/health-db");

  // 1. Live.
  let res = await GET();
  assert.equal(res.status, 200, "a live database → 200");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { ok: true }, "nothing but ok");
  console.log("ok: 1. live database → 200 { ok: true }");

  // 2. Stopped: after the reuse window, the route says down, within the timeout.
  pgCtl("-m", "fast", "stop");
  await sleep(RESULT_TTL_MS + 200);
  const t0 = Date.now();
  res = await GET();
  const took = Date.now() - t0;
  assert.equal(res.status, 503, "a stopped database → 503");
  assert.deepEqual(await res.json(), { ok: false }, "no error text");
  assert.ok(took < PING_TIMEOUT_MS + 1_000, `answered within the timeout (${took} ms)`);
  console.log(`ok: 2. stopped database → 503 { ok: false } in ${took} ms`);

  // 3. Started again: after the reuse window, up again.
  pgCtl("-l", `${dir}.log`, "-w", "start");
  await sleep(RESULT_TTL_MS + 200);
  let up = false;
  for (let i = 0; i < 10 && !up; i++) {
    res = await GET();
    up = res.status === 200;
    if (!up) await sleep(RESULT_TTL_MS + 200);
  }
  assert.ok(up, "back to 200 once the database is up again");
  console.log("ok: 3. database started again → 200 (nothing stuck on down)");

  console.log("\nALL HEALTH DB (REAL POSTGRES) TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
