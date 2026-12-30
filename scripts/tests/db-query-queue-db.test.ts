// A refused query is removed from the driver's queue (scripts/patch-postgres.mjs),
// on a THROWAWAY Postgres. Every query asks for its own mark, and every answer
// must carry it. Three refusals: a missing value, too many values, a raw date.
//   1. alone, then the same connection answers again;
//   2. behind a running query, with others behind it;
//   3. inside a transaction;
//   4. the site's own access and a second pool, five connections each.
// 1 to 3 with prepared statements and without. Skipped in a plain `npm test`.
// Run: bash scripts/db-query-queue-db.sh

import assert from "node:assert/strict";

const url = process.env.DB_QUERY_QUEUE_DB_URL;
if (!url) {
  console.log("SKIPPED db-query-queue-db (see scripts/db-query-queue-db.sh)");
  process.exit(0);
}
const { hostname } = new URL(url);
if (hostname !== "127.0.0.1") throw new Error(`refusing non-local database host ${hostname}`);
process.env.DATABASE_URL = url;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main() {
  const { eq, sql } = await import("drizzle-orm");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { pgTable, text } = await import("drizzle-orm/pg-core");
  const { default: postgres } = await import("postgres");
  const { db: site } = await import("../../lib/db");
  const uncaught: string[] = [];
  process.on("uncaughtException", (e) => uncaught.push(e.message));
  process.on("unhandledRejection", (e) => uncaught.push(String(e)));

  type Db = Pick<typeof site, "execute" | "select">;
  const words = pgTable("words", { word: text("word") });
  const many = Array(65_535).fill(1);
  const REFUSED: Record<string, [(db: Db) => Promise<unknown>, RegExp]> = {
    "a missing value": [(db) => db.select().from(words).where(eq(words.word, undefined as unknown as string)), /^UNDEFINED_VALUE$/],
    "too many values": [(db) => db.execute(sql`SELECT ${sql.join(many.map((n) => sql`${n}`), sql`, `)}`), /^MAX_PARAMETERS_EXCEEDED$/],
    "a raw date": [(db) => db.execute(sql`SELECT ${new Date(0)}::text AS mark`), /^ERR_INVALID_ARG_TYPE$/],
  };

  const end = (p: Promise<unknown>) => Promise.race([p, wait(5_000).then(() => "no answer")]);
  const code = (e: unknown) => String((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code ?? e);
  let n = 0;
  /** One query with a mark of its own, as a value or written in: its answer, or what came instead. */
  const marked = (db: Db, asValue: boolean, seconds = 0) => {
    const mark = `m${++n}`;
    const sleep = sql.raw(`pg_sleep(${seconds})::text AS slept`);
    const asked = db.execute(asValue ? sql`SELECT ${mark}::text AS mark, ${sleep}` : sql`SELECT ${sql.raw(`'${mark}'`)} AS mark, ${sleep}`);
    return end(asked.then((r) => ([...r] as { mark?: string }[]).map((x) => x.mark).join() === mark || `another answer: ${JSON.stringify([...r])}`, code));
  };
  const refused = (db: Db, kind: string) => end(REFUSED[kind][0](db).then(() => "answered", code)).then((c) => REFUSED[kind][1].test(String(c)) || `${kind}: ${c}`);
  const own = async (all: Promise<unknown>[], what: string) => assert.deepEqual(await Promise.all(all), all.map(() => true), what);

  const pools: ReturnType<typeof postgres>[] = [];
  const pool = (max: number, prepare: boolean) => {
    pools.push(postgres(url!, { max, prepare }));
    return drizzle(pools[pools.length - 1]);
  };
  const pid = async (db: Db) => Number([...(await db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`))][0].pid);
  await site.execute(sql`CREATE TABLE words (word text)`);

  for (const prepare of [false, true]) {
    const how = prepare ? "prepared" : "not prepared";
    const one = pool(1, prepare);
    const before = await pid(one);
    // Twice: the second time, a prepared statement is already known.
    for (const kind of Object.keys(REFUSED)) for (let i = 0; i < 2; i++) await own([refused(one, kind), marked(one, false), marked(one, true)], `1. ${kind}, ${how}`);
    for (const kind of Object.keys(REFUSED)) {
      await own([refused(one, kind)], `1. ${kind} alone, ${how}`);
      await own([refused(one, kind), refused(one, kind)], `1. ${kind} twice together, ${how}`);
      await own([marked(one, true)], `1. after ${kind} alone, ${how}`);
    }
    for (const kind of Object.keys(REFUSED))
      for (const ahead of [0, 3]) {
        const running = marked(one, false, 0.2);
        await wait(50);
        const waiting = Array.from({ length: ahead }, () => marked(one, false));
        const twice = [refused(one, kind), refused(one, kind)];
        await own([running, ...waiting, ...twice, ...Array.from({ length: 6 }, (_, i) => marked(one, i % 2 === 1))], `2. ${kind} behind ${ahead + 1}, ${how}`);
        await own([marked(one, false), marked(one, true)], `2. after ${kind}, ${how}`);
      }
    // The first one with a value: the others wait for it, and leave one at a time.
    for (const kind of Object.keys(REFUSED)) for (const firstHasValue of [false, true]) {
      const inside: Promise<unknown>[] = [];
      const whole = one.transaction(async (tx) => {
        inside.push(marked(tx as unknown as Db, firstHasValue, 0.1), refused(tx as unknown as Db, kind), marked(tx as unknown as Db, false), marked(tx as unknown as Db, true));
        await Promise.all(inside);
      });
      assert.match(String(await end(whole.then(() => "done", code))), REFUSED[kind][1], `3. the transaction ends with its refusal: ${kind}, ${how}`);
      await own(inside, `3. ${kind} in a transaction, ${how}`);
      await own([marked(one, false), marked(one, true)], `3. after ${kind}, ${how}`);
    }
    assert.equal(await pid(one), before, "the same connection all along");
    console.log(`ok: 1 to 3, ${how}: alone, behind others, in a transaction`);
  }

  const second = pool(5, false);
  for (let round = 0; round < 3; round++)
    for (const kind of Object.keys(REFUSED)) {
      const all: Promise<unknown>[] = [];
      for (const db of [site, second]) for (let i = 0; i < 5; i++) all.push(marked(db, false, 0.2));
      await wait(round ? 80 : 0);
      for (const db of [site, second]) for (let i = 0; i < 24; i++) all.push(i % 6 === 0 ? refused(db, kind) : marked(db, i % 4 === 1));
      await own(all, `4. ${kind}, two pools`);
    }
  console.log("ok: 4. two pools of five");

  assert.deepEqual(uncaught, []);
  await Promise.all(pools.map((p) => p.end()));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
