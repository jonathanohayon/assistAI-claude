// lib/db/older-connections.ts with the site's own database access, a THROWAWAY Postgres
// behind a local door that can stop passing anything on:
//   1. a long query on a database that has run all along ends by itself;
//   2. the database starts again behind the door: what was sent before ends
//      with an error, five connections come back, idle or busy;
//   3. the question refused, or without an answer: nothing is closed, and one
//      question at a time, for two pools as for one;
//   4. a connection asked for before the database started, open after: kept;
//   5. a refused opening, an unknown name, a name that changes address;
//   6. queries sent all along while the older connections are closed: each ends
//      with its own answer or with an error, and no error reaches nobody;
//   7. a connection the site ended, whose close never comes, is closed; one
//      that waits for nothing asks nothing; a state not known closes nothing.
// Skipped in a plain `npm test`. Run: bash scripts/db-older-connections-db.sh

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import dns from "node:dns";
import net, { connect, createServer, type AddressInfo, type Socket } from "node:net";

const { OLDER_DB_URL: url, OLDER_DB_DIR: dir, OLDER_DB_SSL: mode } = process.env;
if (!url || !dir || !mode) {
  console.log("SKIPPED db-older-connections-db (see scripts/db-older-connections-db.sh)");
  process.exit(0);
}
const { hostname, port } = new URL(url);
if (hostname !== "127.0.0.1") throw new Error(`refusing non-local database host ${hostname}`);

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const pgCtl = (...a: string[]) =>
  new Promise<void>((ok, no) =>
    spawn("pg_ctl", ["-D", dir, "-l", `${dir}.log`, "-w", "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`, ...a], { stdio: "ignore", env: { ...process.env, LC_ALL: "C" } }).on("exit", (c) => (c ? no(new Error(`pg_ctl ${a}: ${c}`)) : ok())),
  );

let shut = false;
let refuse = false;
let opened = 0;
let unanswered = 0;
let mostUnanswered = 0;
const links = new Set<{ quiet: boolean }>();
const questions = new Set<Socket>(); // asked while the door was shut, or did not answer
let deaf = false; // opens normally, then never answers the question
const pass = (site: Socket) => {
  site.on("error", () => undefined);
  opened++;
  if (refuse) return void site.destroy();
  if (shut) {
    mostUnanswered = Math.max(mostUnanswered, ++unanswered);
    questions.add(site);
    let gone = false;
    const leaves = () => void (gone || ((gone = true), unanswered--));
    site.resume().on("end", leaves).on("close", () => (leaves(), questions.delete(site)));
    return;
  }
  const link = { quiet: false };
  links.add(link);
  const base = connect(Number(port), "127.0.0.1");
  base.on("error", () => undefined);
  site.on("data", (x) => {
    if (deaf && x.includes("pg_postmaster_start_time")) {
      link.quiet = true;
      questions.add(site);
      site.on("close", () => questions.delete(site));
    }
    if (!link.quiet) base.write(x);
  });
  base.on("data", (x) => link.quiet || site.write(x));
  base.on("close", () => link.quiet || site.destroy());
  site.on("end", () => link.quiet || site.end()); // quiet: not even the goodbye is answered
  site.on("close", () => base.destroy());
};
const door = createServer({ allowHalfOpen: true }, pass);
const otherDoor = createServer({ allowHalfOpen: true }, pass);

// The database's name, as the site looks it up.
const NAME = "db.example.test";
let address: string | null = "127.0.0.1";
let hold: Promise<void> | null = null;
const lookup = dns.lookup;
dns.lookup = ((name: string, options: { all?: boolean }, done: (...a: unknown[]) => void) => {
  if (name !== NAME) return lookup(name, options, done as never);
  void (async () => {
    await hold;
    if (!address) return done(Object.assign(new Error("unknown name"), { code: "ENOTFOUND" }));
    const family = address.includes(":") ? 6 : 4;
    if (options.all) done(null, [{ address, family }]);
    else done(null, address, family);
  })();
}) as typeof dns.lookup;
const quiet = () => {
  for (const l of links) l.quiet = true;
  links.clear();
};

async function main() {
  await new Promise<void>((r) => door.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => otherDoor.listen((door.address() as AddressInfo).port, "::1", r));
  process.env.DATABASE_URL = `postgres://postgres@${NAME}:${(door.address() as AddressInfo).port}/postgres?sslmode=${mode}`;
  const uncaught: string[] = [];
  process.on("uncaughtException", (e) => uncaught.push(e.message));
  process.on("unhandledRejection", (e) => uncaught.push(String(e)));
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { askRunning, connectionWatch, olderThan, startOf, watchTimes } = await import("../../lib/db/older-connections");
  const { connectionLostDeps } = await import("../../lib/db/connection-lost");
  const lines: string[] = [];
  Object.assign(connectionLostDeps, { line: (t: string) => lines.push(t), mail: async () => void lines.push("mail"), lineMs: 300, mailMs: 300 });
  Object.assign(watchTimes, { waitMs: 1_500, everyMs: 1_500, answerMs: 1_500, tickMs: 1_000 });

  assert.deepEqual(olderThan([{ openedAt: 0 }, { openedAt: 8_900 }, { openedAt: 8_960 }, { openedAt: 9_500 }, { openedAt: Infinity }], 9_000, 10_000), [{ openedAt: 0 }, { openedAt: 8_900 }]);

  const code = (e: unknown) => String((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code);
  const pids = async () => new Set((await Promise.all(Array.from({ length: 5 }, () => db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid, pg_sleep(0.2)`)))).map((r) => r[0].pid));
  const [{ ssl }] = await db.execute<{ ssl: boolean }>(sql`SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()`);
  assert.equal(ssl, mode === "require");

  // The database's own clock set back, then further back than its start, then a new start.
  const first1 = startOf({ id: "a", runningMs: 9_000 }, 10_000);
  assert.deepEqual(first1, { id: "a", at: 1_000 });
  assert.deepEqual(startOf({ id: "a", runningMs: 2_000 }, 12_000, first1), first1);
  assert.throws(() => startOf({ id: "a", runningMs: -1 }, 12_000, first1), /no answer/);
  assert.throws(() => startOf({ id: "a", runningMs: NaN }, 12_000, first1), /no answer/);
  assert.deepEqual(startOf({ id: "b", runningMs: 500 }, 20_000, first1), { id: "b", at: 19_500 });

  // 1.
  const before = await pids();
  assert.equal(before.size, 5);
  const o = opened;
  await db.execute(sql`SELECT pg_sleep(7)`);
  assert.ok(opened > o, "the question was asked");
  assert.deepEqual([...(await pids())].sort(), [...before].sort(), "the same five connections");
  assert.deepEqual(lines, []);
  console.log(`ok: 1. a long query ends by itself (${mode})`);

  // 2.
  for (const busy of [false, true]) {
    await pids();
    const held = busy
      ? [db.execute(sql`SELECT pg_sleep(600)`).then(() => "ok", code), db.transaction(async (tx) => { await tx.execute(sql`SELECT 1`); await wait(1_000); await tx.execute(sql`SELECT 2`); }).then(() => "ok", code)]
      : [];
    await wait(200);
    shut = true;
    quiet();
    await pgCtl("-m", "immediate", "stop");
    const asked = Array.from({ length: 8 }, () => db.execute(sql`SELECT 1`).then(() => "ok", code));
    await wait(1_500);
    await pgCtl("start");
    shut = false;
    const ends = await Promise.race([Promise.all([...held, ...asked]), wait(15_000).then(() => "waiting")]);
    assert.notEqual(ends, "waiting", "what was sent before has ended");
    for (const [i, e] of (ends as string[]).entries()) assert.ok(e === "CONNECTION_CLOSED" || (i >= held.length && e === "ok"), e);
    const all = await Promise.race([pids(), wait(15_000).then(() => null)]);
    assert.equal(all?.size, 5, "five connections");
  }
  console.log(`ok: 2. a database that started again: five new connections (${mode})`);

  // 3.
  await wait(3_000);
  lines.length = 0;
  // A second copy of the file with a pool of its own, as the built site can hold.
  const file = require.resolve("../../lib/db/older-connections");
  const first = require.cache[file];
  delete require.cache[file];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const copy = require(file) as typeof import("../../lib/db/older-connections");
  require.cache[file] = first;
  assert.notEqual(copy.watchTimes, watchTimes, "two copies");
  Object.assign(copy.watchTimes, watchTimes);
  const { default: postgres } = await import("postgres");
  const options = { max: 5, prepare: false, watch: copy.connectionWatch(copy.askRunning(postgres, process.env.DATABASE_URL!)) };
  const second = postgres(process.env.DATABASE_URL!, options);
  for (const how of ["refused", "no answer"]) {
    const same = await pids();
    await Promise.all(Array.from({ length: 5 }, () => second`SELECT pg_sleep(0.2)`));
    refuse = how === "refused";
    shut = !refuse;
    const from = opened;
    const ends = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? db.execute(sql`SELECT pg_sleep(9)`) : second`SELECT pg_sleep(9)`).then(() => "ok", code)));
    assert.deepEqual(ends, Array(10).fill("ok"), how);
    assert.ok(opened - from >= 2 && opened - from <= 6, `${how}: ${opened - from} questions in 9 s, with a pause between two`);
    refuse = shut = false;
    assert.deepEqual([...(await pids())].sort(), [...same].sort(), `${how}: the same five connections`);
    await wait(2_000);
  }
  const closed = async (how: string) => {
    await wait(watchTimes.answerMs + watchTimes.tickMs + 1_000); // the last question's end
    assert.ok(questions.size > 1, `${how}: several questions`);
    for (let knock = 0; knock < 2; knock++) {
      for (const q of questions) q.write("?"); // a closed connection refuses the second, one left open takes both
      await wait(300);
    }
    assert.equal(questions.size, 0, `${how}: each question's connection is closed`);
  };
  await closed("no answer");
  if (mode === "disable") {
    // Encrypted, the door can't tell the question from the rest.
    deaf = true;
    await db.execute(sql`SELECT pg_sleep(9)`);
    await closed("open, then no answer");
    deaf = false;
  }
  await second.end();
  assert.equal(mostUnanswered, 1, "one question at a time");
  assert.deepEqual(lines, []);
  console.log(`ok: 3. no answer closes nothing, one question at a time (${mode})`);

  // 4.
  await pgCtl("-m", "fast", "stop");
  await wait(500);
  let release = () => {};
  hold = new Promise((r) => (release = r));
  const early = pids();
  await wait(2_500);
  await pgCtl("start");
  await wait(300);
  release();
  hold = null;
  const young = await early;
  assert.equal(young.size, 5);
  await wait(500);
  lines.length = 0;
  await db.execute(sql`SELECT pg_sleep(6)`);
  assert.deepEqual([...(await pids())].sort(), [...young].sort(), "the same five connections");
  assert.deepEqual(lines, []);
  console.log(`ok: 4. a connection open after the start is kept, however long it took (${mode})`);

  // 5.
  const ask = () => Promise.race([db.execute(sql`SELECT 1`).then(() => "ok", code), wait(5_000).then(() => "waiting")]);
  // What was sent on an older connection ends with its error; then five new ones.
  const back = async (what: string) => {
    const end = Date.now() + 15_000;
    for (let n = 0; n !== 5; ) {
      assert.ok(Date.now() < end, what);
      n = await Promise.race([pids().then((p) => p.size, () => 0), wait(15_000).then(() => 0)]);
    }
  };
  await pgCtl("-m", "fast", "stop");
  refuse = true;
  await wait(300);
  assert.match(await ask(), /^(CONNECTION_CLOSED|CONNECTION_NOT_OPEN|ECONNRESET|EPIPE)$/);
  refuse = false;
  address = null;
  await wait(1_200);
  assert.equal(await ask(), "ENOTFOUND");
  await pgCtl("start");
  address = "127.0.0.1";
  await back("a name known again");
  shut = true;
  quiet();
  await pgCtl("-m", "immediate", "stop");
  const waiting = ask();
  await pgCtl("start");
  shut = false;
  address = "::1";
  const through = new Promise((r) => otherDoor.once("connection", r));
  await back("a new address");
  await through;
  assert.notEqual(await waiting, "ok");
  assert.deepEqual(uncaught, []);
  console.log(`ok: 5. refused, unknown name, new address (${mode})`);

  // 6.
  address = "127.0.0.1";
  await back("the first address again");
  const text = "x".repeat(1_100); // sent at once, not with the next ones
  let n = 0;
  const own = () => {
    const id = ++n;
    return db.execute<{ id: number }>(sql.raw(`SELECT ${id} AS id, '${text}' AS t`)).then((a) => (a[0].id === id ? "own" : "another's"), code);
  };
  const destroy = net.Socket.prototype.destroy;
  for (let round = 0; round < 3; round++) {
    await pids();
    shut = true;
    quiet();
    await pgCtl("-m", "immediate", "stop");
    const sent = Array.from({ length: 10 }, own);
    let closing = 0;
    // The moment the site closes one of its connections, two more leave.
    net.Socket.prototype.destroy = function (this: Socket, ...e) {
      if (!this.destroyed && this.remotePort === (door.address() as AddressInfo).port && closing++ < 5) process.nextTick(() => sent.push(own(), own()));
      return destroy.apply(this, e);
    };
    await pgCtl("start");
    shut = false;
    const end = Date.now() + 15_000;
    while (closing < 5) {
      assert.ok(Date.now() < end, "the five are closed");
      await wait(50);
    }
    await wait(500);
    net.Socket.prototype.destroy = destroy;
    const answers = await Promise.race([Promise.all(sent), wait(15_000).then(() => null)]);
    assert.ok(answers, "each has ended");
    assert.equal(answers.length, 20);
    assert.ok(!answers.includes("another's"));
    assert.ok(answers.slice(0, 10).includes("CONNECTION_CLOSED"));
    await back("five connections");
    assert.deepEqual(uncaught, []);
  }
  console.log(`ok: 6. queries sent while the older connections are closed (${mode})`);

  // 7.
  const states: string[] = [];
  const raw: Socket[] = [];
  const seen = connectionWatch(askRunning(postgres, process.env.DATABASE_URL!));
  const one = postgres(process.env.DATABASE_URL!, {
    max: 1,
    prepare: false,
    watch: (s: Socket, state: () => "waits" | "ended" | "") => {
      raw.push(s);
      seen(s, () => (states.push(state()), state()));
    },
  } as object);
  await one`SELECT 1`;
  const asked = opened;
  await wait(4_000);
  assert.deepEqual([...new Set(states)], [""], "waits for nothing");
  assert.equal(opened, asked, "nothing asked");
  quiet();
  void one.end({ timeout: 30 });
  await wait(5_000);
  assert.equal(raw[0].destroyed, true, "ended by the site, then closed");
  assert.ok(states.includes("ended"));
  const kept = postgres(process.env.DATABASE_URL!, { max: 1, prepare: false, watch: (s: Socket) => (raw.push(s), seen(s, () => undefined as never)) } as object);
  const slow = opened;
  await kept`SELECT pg_sleep(5)`;
  assert.equal(raw.at(-1)!.destroyed, false, "a state not known");
  assert.equal(opened, slow + 1, "nothing asked");
  assert.deepEqual(uncaught, []);
  console.log(`ok: 7. ended, waiting for nothing, not known (${mode})`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
