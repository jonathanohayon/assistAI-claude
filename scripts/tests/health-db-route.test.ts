// GET /api/health/db: the database half of the health check, for an external
// uptime check. /api/health itself stays database-free (health-route.test.ts).
//
// Run with: npx tsx scripts/tests/health-db-route.test.ts
//
// Pins:
//   - a DEAD database → 503 { ok: false }, no-store, no error text. Proven on
//     the REAL route with DATABASE_URL unset (the app's db client throws, the
//     same as an unreachable database), no mock;
//   - the checker: a live ping → ok; a rejecting / throwing ping → down; a
//     HUNG ping → down after the timeout (never hangs the caller); concurrent
//     checks share ONE ping; a result is reused for the TTL, then re-checked;
//   - the proxy never runs on /api/health/db (no locale redirect, no auth);
//   - the Railway healthcheck /api/health is untouched (still database-free).

import { AsyncLocalStorage } from "node:async_hooks";
import assert from "node:assert/strict";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

async function main() {
  // 1. The real route with a dead database (DATABASE_URL unset).
  delete process.env.DATABASE_URL;
  const { GET, dynamic } = await import("../../app/api/health/db/route");
  assert.equal(dynamic, "force-dynamic", "never prerendered");
  const res = await GET();
  assert.equal(res.status, 503, "a dead database → 503");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(body, { ok: false }, "no error text, no timing, no data");
  console.log("ok: 1. the real route, database unreachable → 503 { ok: false }, no-store, nothing else");

  // 2. The checker, with a fake ping and a fixed clock.
  const { makeHealthDbCheck, PING_TIMEOUT_MS, RESULT_TTL_MS } = await import("../../lib/health-db");
  assert.equal(PING_TIMEOUT_MS, 2_000);
  assert.equal(RESULT_TTL_MS, 5_000);
  let t = 1_000_000;
  const now = () => t;

  // 2a. live → ok
  let pings = 0;
  const live = makeHealthDbCheck({ ping: async () => void pings++, now });
  assert.equal(await live(), true, "a live database → ok");
  assert.equal(pings, 1);

  // 2b. reuse within the TTL, re-check after it
  t += RESULT_TTL_MS - 1;
  assert.equal(await live(), true);
  assert.equal(pings, 1, "within the TTL: no new query");
  t += 2;
  assert.equal(await live(), true);
  assert.equal(pings, 2, "after the TTL: one new query");
  console.log("ok: 2a-b. live → ok; a result is reused for the TTL, then re-checked");

  // 2c. rejecting and throwing pings → down
  const rejecting = makeHealthDbCheck({ ping: () => Promise.reject(new Error("connection refused")), now });
  assert.equal(await rejecting(), false, "a rejecting ping → down");
  const throwing = makeHealthDbCheck({
    ping: () => {
      throw new Error("DATABASE_URL is not set");
    },
    now,
  });
  assert.equal(await throwing(), false, "a synchronously throwing ping → down");
  console.log("ok: 2c. a rejecting or throwing ping → down");

  // 2d. a HUNG ping → down after the timeout, the caller never hangs
  const hung = makeHealthDbCheck({ ping: () => new Promise(() => {}), now, timeoutMs: 50 });
  const t0 = Date.now();
  assert.equal(await hung(), false, "a hung database → down");
  const waited = Date.now() - t0;
  assert.ok(waited >= 40 && waited < 1_000, `answered after the timeout, not hung (waited ${waited} ms)`);
  console.log("ok: 2d. a hung ping → down after the timeout");

  // 2e. concurrent checks share ONE in-flight ping
  let shared = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const slow = makeHealthDbCheck({
    ping: async () => {
      shared++;
      await gate;
    },
    now,
  });
  const many = Promise.all([slow(), slow(), slow(), slow(), slow()]);
  release();
  assert.deepEqual(await many, [true, true, true, true, true]);
  assert.equal(shared, 1, "five concurrent checks → ONE query");
  console.log("ok: 2e. concurrent checks share one in-flight ping");

  // 2f. A HUNG database: ten requests over 30 s of (fake) time, a query that never settles.
  {
    let hungPings = 0;
    let ft = 5_000_000;
    const hungForever = makeHealthDbCheck({ ping: () => (hungPings++, new Promise(() => {})), now: () => ft, timeoutMs: 5 });
    for (let i = 0; i < 10; i++) {
      assert.equal(await hungForever(), false, "a hung database → down");
      ft += 3_000;
    }
    // A query that never settles holds its pool connection: never a second one.
    assert.equal(hungPings, 1, `a hung database → exactly ONE query outstanding, got ${hungPings}`);
    console.log("ok: 2f. a hung database, 10 requests over 30 s → ONE query (never more than one outstanding)");
  }

  // 2g. Once the stuck query SETTLES, the next check (after the reuse window) queries again.
  {
    let n = 0;
    let settle: () => void = () => {};
    let gt = 9_000_000;
    const recovering = makeHealthDbCheck({
      ping: () => {
        n++;
        return n === 1 ? new Promise<void>((r) => (settle = r)) : Promise.resolve();
      },
      now: () => gt,
      timeoutMs: 5,
    });
    assert.equal(await recovering(), false, "the first query hangs → down");
    gt += 6_000;
    assert.equal(await recovering(), false, "still outstanding → down, no new query");
    assert.equal(n, 1);
    settle();
    await new Promise((r) => setTimeout(r, 0));
    gt += 6_000;
    assert.equal(await recovering(), true, "settled → a new query, up again");
    assert.equal(n, 2);
    console.log("ok: 2g. after the stuck query settles, checks query again (nothing stuck on down)");
  }

  // 3. The proxy never runs on it; /api/health is still database-free.
  const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
  const { config } = await import("../../proxy");
  for (const url of ["/api/health/db", "/api/health/db?x=1"]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url }), false, `proxy must not run on ${url}`);
  }
  const plain = await import("../../app/api/health/route");
  const r = plain.GET();
  assert.equal(r.status, 200, "/api/health still answers 200 with a dead database");
  console.log("ok: 3. the proxy never runs on /api/health/db; /api/health unchanged (200 with a dead database)");

  console.log("\nALL HEALTH DB ROUTE TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
