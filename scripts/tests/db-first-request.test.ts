// The first request on a new connection is the site's own: the driver asks
// nothing for itself (its array types), and the answer goes to who asked.
// No database: a small server speaks the opening of a connection.
// npx tsx scripts/tests/db-first-request.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";

const message = (type: string, body: Buffer) => {
  const head = Buffer.alloc(5);
  head.write(type, 0);
  head.writeInt32BE(4 + body.length, 1);
  return Buffer.concat([head, body]);
};
const int = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};
const OPENED = Buffer.concat([message("R", int(0)), message("K", Buffer.concat([int(1), int(2)])), message("Z", Buffer.from("I"))]);

async function main() {
  const left: unknown[] = [];
  process.on("unhandledRejection", (e) => left.push(e));
  /** The first thing asked on each connection. */
  const asked: string[] = [];
  const server = createServer((socket: Socket) => {
    let opened = false;
    socket.on("error", () => undefined);
    socket.on("data", (data) => {
      if (opened) {
        asked.push(data.toString("latin1"));
        socket.destroy();
        return;
      }
      opened = true;
      socket.write(OPENED);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  process.env.DATABASE_URL = `postgres://u:p@127.0.0.1:${port}/d`;

  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  // 1. A query, then a transaction, each the first on its connection.
  await assert.rejects(db.execute(sql`SELECT 'the site asks'`));
  await assert.rejects(db.transaction(async (tx) => tx.execute(sql`SELECT 1`)));
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(asked.length, 2);
  assert.match(asked[0], /the site asks/);
  assert.match(asked[1], /begin/);
  assert.equal(left.length, 0, "nothing is left over");
  console.log("ok: 1. the first request on a connection is ours, and its answer comes to us");

  // 2. The same for the migrations' connections.
  const opens = readFileSync("scripts/migrate.mjs", "utf8").match(/\bpostgres\(url,[^)]*\)/g) ?? [];
  assert.equal(opens.length, 2);
  for (const open of opens) assert.match(open, /fetch_types: false/);
  console.log("ok: 2. the migrations' connections too");

  // 3. No column is a list: the driver gives a list as text.
  const { getTableColumns, is } = await import("drizzle-orm");
  const { PgTable } = await import("drizzle-orm/pg-core");
  const tables = Object.values(await import("../../lib/db/schema")).filter((x) => is(x, PgTable));
  assert.ok(tables.length > 20, `${tables.length} tables`);
  for (const table of tables) {
    for (const column of Object.values(getTableColumns(table as InstanceType<typeof PgTable>))) assert.doesNotMatch(column.getSQLType(), /\[\d*\]$/, column.name);
  }
  console.log("ok: 3. no column of the schema is a list");
  // 4. The lists our SQL makes stay in the database: one element is read, or
  // none. A new one is added here once a test reads what comes back.
  const LISTS: Record<string, number> = {
    "app/api/dashboard/client-visits/route.ts": 1, // [1]: calls-connector-filter-db
    "lib/calls/query.ts": 1, // [1]: calls-routes-db
    "lib/connectors/page.ts": 1, // [1]: calls-is-test-db
    "lib/events/orphan-scrub-run.ts": 3, // in a condition: orphan-events-scrub-db
  };
  const LIST = /\barray_agg\s*\(|\b(?:any|all)\s*\(\s*\$\{|\bunnest\s*\(|\bARRAY\[|'\{\}'::\w+\[\]|\bsql\.param\s*\(|\bsql\.array\s*\(|\b(?:string|regexp_split)_to_array\s*\(|\bregexp_match\s*\(/gi;
  assert.equal("x = ANY(${ids}) array_agg(a) unnest(b) sql.array(c) regexp_match(d, e) regexp_split_to_array(f, g)".match(LIST)?.length, 6);
  const found: Record<string, number> = {};
  const { execFileSync } = await import("node:child_process");
  for (const file of execFileSync("git", ["ls-files", "-co", "--exclude-standard", "app", "lib"], { encoding: "utf8" }).split("\n")) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = readFileSync(file, "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
    const n = code.match(LIST)?.length ?? 0;
    if (n > 0) found[file] = n;
  }
  assert.deepEqual(found, LISTS);
  console.log("ok: 4. no list made in SQL is read whole");
  console.log("ALL DB FIRST REQUEST TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
