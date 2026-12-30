// The site's own database access (lib/db/index.ts, with the driver as
// scripts/patch-postgres.mjs changes it) while a THROWAWAY Postgres stops and
// starts again:
//   1. 0, 1 and 5 transactions open at the stop: each ends with an error, every
//      connection comes back, never more than five;
//   2. several stops in a row, and one of AWAY_S seconds;
//   3. a transaction ends with its connection;
//   4. the same behind something that resets, or closes at once;
//   5. the log line and the e-mail.
// Skipped in a plain `npm test`. Run: bash scripts/db-connections-db.sh

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";

const url = process.env.DB_CONNECTIONS_DB_URL;
const dir = process.env.DB_CONNECTIONS_DB_DIR;
if (!url || !dir) {
  console.log("SKIPPED db-connections-db (see scripts/db-connections-db.sh)");
  process.exit(0);
}
const { hostname, port } = new URL(url);
if (hostname !== "127.0.0.1") throw new Error(`refusing non-local database host ${hostname}`);
process.env.DATABASE_URL = url;
const awayMs = Number(process.env.AWAY_S ?? 3) * 1000;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const pgCtl = (...a: string[]) =>
  new Promise<void>((ok, no) =>
    spawn("pg_ctl", ["-D", dir, "-l", `${dir}.log`, "-w", "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, ...a], { stdio: "ignore", env: { ...process.env, LC_ALL: "C" } }).on("exit", (c) => (c ? no(new Error(`pg_ctl ${a}: ${c}`)) : ok())),
  );

async function main() {
  const { sql } = await import("drizzle-orm");
  const { default: postgres } = await import("postgres");
  const { db } = await import("../../lib/db");
  const { connectionLostDeps, reopenAfter } = await import("../../lib/db/connection-lost");
  const uncaught: string[] = [];
  process.on("uncaughtException", (e) => uncaught.push(e.message));
  process.on("unhandledRejection", (e) => uncaught.push(String(e)));
  const lines: string[] = [];
  const mails: number[] = [];
  Object.assign(connectionLostDeps, { line: (t: string) => lines.push(t), mail: async (n: number) => void mails.push(n), lineMs: 300, mailMs: 1_500 });

  const beside = async <T,>(run: (q: ReturnType<typeof postgres>) => Promise<T>): Promise<T> => {
    const q = postgres(url!, { max: 1, onnotice: () => undefined, connection: { application_name: "beside" } });
    try {
      return await run(q);
    } finally {
      await q.end();
    }
  };
  const open = () => beside(async (q) => Number((await q`SELECT count(*) AS n FROM pg_stat_activity WHERE backend_type = 'client backend' AND application_name <> 'beside'`)[0].n));
  const fill = () => Promise.all(Array.from({ length: 5 }, () => db.execute(sql`SELECT pg_sleep(0.2)`)));
  const code = (e: unknown) => String((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code);

  /** `held` transactions open, the server away for `ms`: everything ends, five connections come back. */
  async function stop(held: number, how: string, ms: number) {
    await fill();
    const ends = Array.from({ length: held }, () => db.transaction(async (tx) => void (await tx.execute(sql`SELECT pg_sleep(600)`))).then(() => "ok", code));
    await wait(200);
    await pgCtl("-m", how, "stop");
    const asked = db.execute(sql`SELECT 1`).then(() => "ok", code);
    const early = await Promise.race([Promise.all([...ends, asked]), wait(5_000).then(() => "waiting")]);
    assert.notEqual(early, "waiting", "an error at once, never a wait");
    for (const e of early as string[]) assert.match(e, /^(CONNECTION_CLOSED|CONNECTION_NOT_OPEN|ECONNREFUSED|ECONNRESET|57P0[123])$/);
    await wait(ms);
    await pgCtl("start");
    const t = Date.now();
    let most = 0;
    for (let ok = false; !ok; ) {
      assert.ok(Date.now() - t < 10_000, `${held} held, ${how}: five connections within 10 s`);
      ok = await fill().then(() => true, () => false);
      const n = await open().catch(() => 0);
      most = Math.max(most, n);
      ok &&= n === 5;
    }
    assert.equal(most, 5);
  }

  for (const how of ["fast", "immediate"]) for (const held of [0, 1, 5]) await stop(held, how, 500);
  console.log("ok: 1. 0, 1 and 5 open transactions, two kinds of stop: five connections back, never more");
  for (let i = 0; i < 4; i++) await stop(5, "immediate", 0);
  await stop(5, "fast", awayMs);
  assert.deepEqual(uncaught, []);
  // Only connections that were open count as lost, never the tries during an absence.
  await fill();
  await wait(700);
  lines.length = 0;
  await pgCtl("-m", "fast", "stop");
  for (let i = 0; i < 30; i++) await db.execute(sql`SELECT 1`).catch(() => undefined);
  await wait(700);
  assert.deepEqual(lines, ["[db] connections lost: 5"]);
  await pgCtl("start");
  console.log(`ok: 2. four stops in a row, then one of ${awayMs / 1000} s; no uncaught error`);

  // The first minute of a clean stop: no new connection, the open ones go on.
  await fill();
  const smart = pgCtl("-m", "smart", "stop");
  await wait(500);
  assert.equal(await beside((q) => q`SELECT 1`).then(() => "ok", code), "57P03");
  for (let i = 0; i < 10; i++) await fill();
  await pgCtl("-m", "fast", "stop");
  await smart;
  await pgCtl("start");
  for (const t = Date.now(); !(await fill().then(() => true, () => false)); ) assert.ok(Date.now() - t < 10_000, "back after a clean stop");
  assert.equal(await open(), 5);
  console.log("ok: 2b. a clean stop: the open connections go on, then come back");

  // 3. A transaction ends with its connection, and nothing of it stays.
  await db.execute(sql`CREATE TABLE marks (v text)`);
  const cut = db
    .transaction(async (tx) => {
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`INSERT INTO marks VALUES ('a') RETURNING pg_backend_pid() AS pid`);
      await beside(async (q) => void (await q`SELECT pg_terminate_backend(${pid})`));
      await tx.execute(sql`INSERT INTO marks VALUES ('b')`);
    })
    .then(() => "ok", code);
  assert.match(await cut, /^(CONNECTION_\w+|57P01)$/);
  assert.deepEqual([...(await db.execute(sql`SELECT v FROM marks`))], []);
  console.log("ok: 3. a transaction ends with its connection");

  // 4. Something between the site and its database: resets, then a door that closes at once.
  const sockets = new Set<{ a: Socket; reset: boolean }>();
  let closing = false;
  const door = createServer((a) => {
    a.on("error", () => undefined);
    if (closing) return void a.end();
    const b = connect(Number(port), "127.0.0.1");
    const c = { a, reset: false };
    sockets.add(c);
    a.on("data", (x) => (c.reset ? a.resetAndDestroy() : b.write(x))).on("close", () => b.destroy());
    b.on("data", (x) => a.write(x)).on("error", () => undefined).on("close", () => a.destroy());
  });
  await new Promise<void>((r) => door.listen(0, "127.0.0.1", r));
  const pool = postgres(`postgres://postgres@127.0.0.1:${(door.address() as AddressInfo).port}/postgres`, { max: 5, prepare: false, backoff: reopenAfter });
  const five = async () => new Set(await Promise.all(Array.from({ length: 5 }, async () => (await pool`SELECT pg_backend_pid() AS pid, pg_sleep(0.2)`)[0].pid))).size;
  for (const held of [0, 1, 5]) {
    for (const t = Date.now(); (await five().catch(() => 0)) < 5; ) assert.ok(Date.now() - t < 10_000);
    const ends = Array.from({ length: held }, () =>
      pool
        .begin(async (tx) => {
          await tx`SELECT 1`;
          await wait(300);
          await tx`SELECT 2`;
        })
        .then(() => "ok", code),
    );
    await wait(150);
    for (const c of sockets) c.reset = true;
    sockets.clear();
    for (const e of await Promise.all(ends)) assert.match(e, /^(CONNECTION_\w+|ECONNRESET)$/);
    const t = Date.now();
    for (let n = 0; n < 5; ) {
      assert.ok(Date.now() - t < 10_000, `${held} held, reset: five connections within 10 s`);
      n = await Promise.race([five().catch(() => 0), wait(3_000).then(() => 0)]);
    }
  }
  closing = true;
  for (const c of sockets) c.a.destroy();
  await wait(100);
  const asked = await Promise.race([Promise.all(Array.from({ length: 10 }, () => pool`SELECT 1`.then(() => "ok", code))), wait(5_000).then(() => "waiting")]);
  assert.deepEqual(asked, Array(10).fill("CONNECTION_CLOSED"), "an error at once, never a wait");
  closing = false;
  for (const t = Date.now(); (await five().catch(() => 0)) < 5; ) assert.ok(Date.now() - t < 10_000);
  await pool.end();
  assert.deepEqual(uncaught, []);
  console.log("ok: 4. resets, and a door that closes at once");

  await wait(2_000);
  assert.ok(lines.length > 0);
  for (const l of lines) assert.match(l, /^\[db\] connections lost: \d+$/);
  assert.equal(mails.length, 1, "one e-mail an hour");
  for (let i = 0; i < 60; i++) assert.ok(reopenAfter(i) > 0 && reopenAfter(i) <= 1);
  console.log("ok: 5. a count per line, one e-mail");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
