// GET /api/health/db against a REAL Postgres:
//   - the database LIVE → 200 { ok: true }, no-store, nothing else in the body;
//   - the same running route after the database is STOPPED (and the 5-s result
//     reuse has expired) → 503 { ok: false }, answered within the timeout;
//   - started again → 200 again (no state stuck on "down").
// Runs only when HEALTH_DB_DB_URL points at a THROWAWAY Postgres whose data
// dir is HEALTH_DB_PG_DIR (scripts/health-db-db.sh starts one); otherwise
// skipped, so plain `npm test` never touches a DB.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
const pgCtl = (...args: string[]) => {
  try {
    // The suite runs under `env -i`: postgres refuses to start without a
    // locale ("postmaster became multithreaded during startup"), so set one,
    // as scripts/lib/pg-free-port.sh does for its own start.
    execFileSync("pg_ctl", ["-D", dir as string, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, LC_ALL: "C" },
    });
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer };
    const log = `${dir}.log`;
    const tail = existsSync(log) ? readFileSync(log, "utf8").split("\n").slice(-12).join("\n") : "(no server log)";
    console.error(`pg_ctl ${args.join(" ")} failed:\n${err.stdout?.toString() ?? ""}${err.stderr?.toString() ?? ""}\n--- server log tail ---\n${tail}`);
    throw e;
  }
};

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
  // The same server options scripts/lib/pg-free-port.sh starts it with (its
  // port, no unix socket, loopback only): a bare `pg_ctl start` would not.
  const port = new URL(url as string).port;
  pgCtl("-o", `-p ${port} -k '' -c listen_addresses=127.0.0.1`, "-l", `${dir}.log`, "-w", "start");
  const restartedAt = Date.now();
  // Evidence for "does the app's db client RECOVER after a Postgres restart?":
  // every attempt is printed with its time since the restart. The first one
  // comes after the reuse window, so a cached 503 can't explain a failure.
  await sleep(RESULT_TTL_MS + 200);
  let up = false;
  for (let i = 0; i < 10 && !up; i++) {
    res = await GET();
    up = res.status === 200;
    console.log(`step 3 attempt ${i + 1}: ${res.status} at +${Date.now() - restartedAt} ms after the restart`);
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
