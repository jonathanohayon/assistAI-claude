// EXPLAIN proof for calls_user_id_created_at_idx (calls (user_id, created_at)).
// Four per-tenant reads it serves:
//   - total: user_id + is_test = false, count + avg duration (lib/dashboard-stats.ts);
//   - month: user_id + created_at >= start of month, sum of duration (same);
//   - list: user_id + is_test = false ORDER BY created_at DESC LIMIT 2000
//     (lib/transcripts.ts), for a HEAVY tenant (8 000 calls > the LIMIT):
//     a Sort before, on the index AND with NO Sort node after;
//   - by user: user_id only, count (the index's first column alone).
// On a DB migrated up to the migration BEFORE the index, seeded with 10 000
// mock calls over 50 mock users: each plans a Seq Scan on calls. Then the REAL
// scripts/migrate.mjs applies the index migration (its log line + the
// batch-duration line asserted) and each plans on the index (Index Scan,
// Index Only Scan or Bitmap Index Scan). A second migrate.mjs run applies
// nothing. Plain EXPLAIN only (node names, no timing assertion).
//
// Needs a THROWAWAY Postgres: run with  bash scripts/calls-index-db.sh
// (sets CALLS_INDEX_DB_URL, 127.0.0.1 only, and CALLS_INDEX_TAG). Skips
// otherwise. DATABASE_URL is never read. Mock data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { clockEnv } from "../lib/test-clock-env.mjs";

const url = process.env.CALLS_INDEX_DB_URL;
const TAG = process.env.CALLS_INDEX_TAG;
if (!url || !TAG) {
  console.log("skip: calls-index DB checks (no CALLS_INDEX_DB_URL — see scripts/calls-index-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing to run against non-local database host ${host}`);

const ROOT = new URL("../../", import.meta.url).pathname;
const INDEX = "calls_user_id_created_at_idx";
const USERS = 50;
const CALLS = 10_000;
// One HEAVY mock tenant on top: more calls than the list's LIMIT 2000, the
// case where the index's order matters (for a ~200-call tenant the planner
// rightly prefers a bitmap scan + a cheap sort of 200 rows).
const HEAVY_CALLS = 8_000;
const TOTAL = CALLS + HEAVY_CALLS;

type PlanNode = { "Node Type": string; "Relation Name"?: string; "Index Name"?: string; Plans?: PlanNode[] };
const flatten = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(flatten)];
const describe = (n: PlanNode) => `${n["Node Type"]}${n["Index Name"] ? ` using ${n["Index Name"]}` : ""}${n["Relation Name"] ? ` on ${n["Relation Name"]}` : ""}`;
const INDEX_NODES = new Set(["Index Scan", "Index Only Scan", "Bitmap Index Scan"]);

async function main() {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url!, { max: 1, onnotice: () => {} });

  const [{ n: idxBefore }] = await sql<{ n: number }[]>`select count(*)::int as n from pg_indexes where indexname = ${INDEX}`;
  assert.equal(idxBefore, 0, "the DB starts without the index (migrated up to the migration before it)");

  // Seed: 50 users, 10 000 calls spread over 60 days, every 10th a test session.
  const users = await sql<{ id: string }[]>`
    insert into users (email, password_hash)
    select 'mock-calls-index-' || g || '@example.test', 'mock-hash' from generate_series(1, ${USERS}) g
    returning id`;
  assert.equal(users.length, USERS);
  await sql`
    insert into calls (user_id, from_number, duration_seconds, is_test, created_at)
    select u.ids[1 + (g % ${USERS})],
           '+1555' || lpad((g % 10000000)::text, 7, '0'),
           g % 600,
           g % 10 = 0,
           now() - (g % 86400) * interval '1 minute'
    from generate_series(1, ${CALLS}) g,
         (select array_agg(id order by email) as ids from users where email like 'mock-calls-index-%') u`;
  await sql`
    insert into calls (user_id, from_number, duration_seconds, is_test, created_at)
    select ${users[0].id}, '+1555' || lpad(g::text, 7, '0'), g % 600, false,
           now() - g * interval '1 minute'
    from generate_series(1, ${HEAVY_CALLS}) g`;
  const [{ n: seeded }] = await sql<{ n: number }[]>`select count(*)::int as n from calls`;
  assert.equal(seeded, TOTAL);
  await sql`analyze calls`;
  const userId = users[7].id;

  const total = (uid: string) => `
    select count(*)::int, coalesce(avg(duration_seconds), 0)::float from calls
    where user_id = '${uid}' and is_test = false`;
  const month = (uid: string) => `
    select coalesce(sum(duration_seconds), 0)::int from calls
    where user_id = '${uid}' and created_at >= date_trunc('month', now())`;
  const plan = async (q: string) => {
    const rows = await sql.unsafe(`explain (format json) ${q}`);
    return (rows[0]["QUERY PLAN"] as { Plan: PlanNode }[])[0].Plan;
  };
  const text = async (q: string) => (await sql.unsafe(`explain ${q}`)).map((r) => r["QUERY PLAN"] as string).join("\n");
  const show = (label: string, t: string) => console.log(`  ${label}:\n${t.split("\n").map((l) => `    ${l}`).join("\n")}`);
  const list = (uid: string) => `
    select id, created_at from calls
    where user_id = '${uid}' and is_test = false
    order by created_at desc limit 2000`;
  const byUser = (uid: string) => `
    select count(*)::int from calls where user_id = '${uid}'`;
  const reads = [
    ["total", total(userId)],
    ["month", month(userId)],
    ["list", list(users[0].id)], // the heavy tenant: > LIMIT rows
    ["byUser", byUser(userId)],
  ] as const;

  // BEFORE: Seq Scan on calls, no index node (the FK alone gives no index).
  for (const [name, q] of reads) {
    const nodes = flatten(await plan(q));
    assert.ok(nodes.some((n) => n["Node Type"] === "Seq Scan" && n["Relation Name"] === "calls"), `${name} before: Seq Scan on calls (${nodes.map(describe).join(" > ")})`);
    assert.ok(!nodes.some((n) => INDEX_NODES.has(n["Node Type"])), `${name} before: no index node`);
    // Presence control for the no-Sort check after: the sensor sees the Sort today.
    if (name === "list") assert.ok(nodes.some((n) => n["Node Type"] === "Sort"), `list before: a Sort node (${nodes.map(describe).join(" > ")})`);
    show(`BEFORE ${name}`, await text(q));
  }

  // The REAL migrate.mjs applies the index migration (clean env, no admin sync).
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DATABASE_URL: url!, ...clockEnv() };
  const runMigrate = () => {
    const r = spawnSync("node", [join(ROOT, "scripts/migrate.mjs")], { cwd: ROOT, env: env as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.split("\n").filter((l) => l.startsWith("[migrate]"));
  };
  const lines = runMigrate();
  const applied = lines.filter((l) => /^\[migrate\] applied \d{4}_/.test(l));
  assert.ok(applied.some((l) => l.startsWith(`[migrate] applied ${TAG} (when `)), `the index migration is applied: ${lines.join(" | ")}`);
  const batch = lines.filter((l) => /^\[migrate\] applied \d+ migration\(s\) in \d+ ms$/.test(l));
  assert.equal(batch.length, 1, "one batch-duration line");
  assert.equal(batch[0].split(" ")[2], String(applied.length), "its count = the applied lines");
  assert.equal(lines[lines.length - 1], "[migrate] ok");
  console.log(`  migrate: ${applied.at(-1)} … ${batch[0]}`);

  const [{ def }] = await sql<{ def: string }[]>`select indexdef as def from pg_indexes where indexname = ${INDEX}`;
  assert.match(def, /ON public\.calls USING btree \(user_id, created_at\)$/);
  // Add-only: the seeded rows are untouched.
  const [{ n: after }] = await sql<{ n: number }[]>`select count(*)::int as n from calls`;
  assert.equal(after, TOTAL, "no data step: the calls rows are unchanged");
  await sql`analyze calls`;

  // AFTER: every read plans on the index, no Seq Scan on calls; the list read
  // has NO Sort node (the index's backward scan gives created_at DESC).
  for (const [name, q] of reads) {
    const nodes = flatten(await plan(q));
    assert.ok(
      nodes.some((n) => INDEX_NODES.has(n["Node Type"]) && n["Index Name"] === INDEX),
      `${name} after: an index node on ${INDEX} (${nodes.map(describe).join(" > ")})`,
    );
    assert.ok(!nodes.some((n) => n["Node Type"] === "Seq Scan" && n["Relation Name"] === "calls"), `${name} after: no Seq Scan on calls`);
    if (name === "list") assert.ok(!nodes.some((n) => n["Node Type"] === "Sort"), `list after: no Sort node (${nodes.map(describe).join(" > ")})`);
    show(`AFTER ${name}`, await text(q));
  }

  // A second boot applies nothing (the migration is recorded once).
  const again = runMigrate();
  assert.ok(!again.some((l) => /^\[migrate\] applied \d{4}_/.test(l)), `second run applies nothing: ${again.join(" | ")}`);
  assert.equal(again[again.length - 1], "[migrate] ok");

  await sql.end();
  console.log("ALL CALLS-INDEX TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
