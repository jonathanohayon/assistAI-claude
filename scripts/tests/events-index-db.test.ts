// EXPLAIN proof for events_user_event_created_idx (events (user_id, event,
// created_at)). The two per-tenant lookups it serves:
//   - app/api/calls/end/route.ts, the WhatsApp dedup: user_id + source +
//     event IN (...) + created_at > cutoff;
//   - app/api/dashboard/call-me/route.ts, the cooldown: user_id + event,
//     ORDER BY created_at DESC LIMIT 1.
// On a DB migrated up to the migration BEFORE the index, seeded with ~10 000
// mock events over 50 mock users: both plan a Seq Scan on events. Then the
// REAL scripts/migrate.mjs applies the index migration (its log line + the
// batch-duration line asserted) and both plan on the index (Index Scan,
// Index Only Scan or Bitmap Index Scan). Plain EXPLAIN only (node names, no
// timing assertion: ANALYZE timings flake).
//
// Needs a THROWAWAY Postgres: run with  bash scripts/events-index-db.sh
// (sets EVENTS_INDEX_DB_URL, 127.0.0.1 only, and EVENTS_INDEX_TAG). Skips
// otherwise. DATABASE_URL is never read. Mock data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { clockEnv } from "../lib/test-clock-env.mjs";

const url = process.env.EVENTS_INDEX_DB_URL;
const TAG = process.env.EVENTS_INDEX_TAG;
if (!url || !TAG) {
  console.log("skip: events-index DB checks (no EVENTS_INDEX_DB_URL — see scripts/events-index-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing to run against non-local database host ${host}`);

const ROOT = new URL("../../", import.meta.url).pathname;
const INDEX = "events_user_event_created_idx";
const USERS = 50;
const EVENTS = 10_000;

type PlanNode = { "Node Type": string; "Relation Name"?: string; "Index Name"?: string; Plans?: PlanNode[] };
const flatten = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(flatten)];
const describe = (n: PlanNode) => `${n["Node Type"]}${n["Index Name"] ? ` using ${n["Index Name"]}` : ""}${n["Relation Name"] ? ` on ${n["Relation Name"]}` : ""}`;
const INDEX_NODES = new Set(["Index Scan", "Index Only Scan", "Bitmap Index Scan"]);

async function main() {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url!, { max: 1, onnotice: () => {} });

  const [{ n: idxBefore }] = await sql<{ n: number }[]>`select count(*)::int as n from pg_indexes where indexname = ${INDEX}`;
  assert.equal(idxBefore, 0, "the DB starts without the index (migrated up to the migration before it)");

  // Seed: 50 users, 10 000 events spread over sources / event names / 30 days.
  const users = await sql<{ id: string }[]>`
    insert into users (email, password_hash)
    select 'mock-events-index-' || g || '@example.test', 'mock-hash' from generate_series(1, ${USERS}) g
    returning id`;
  assert.equal(users.length, USERS);
  await sql`
    insert into events (user_id, level, source, event, message, created_at)
    select u.ids[1 + (g % ${USERS})],
           'info',
           (array['agent','web','whatsapp','calendar','tenant'])[1 + (g % 5)],
           (array['call_received','tool_invoked','call_ended','whatsapp_sent_owner','whatsapp_undelivered_owner',
                  'notify_sent','call_me_started','call_me_failed','booking_created','session_started'])[1 + ((g / 7) % 10)],
           'mock event',
           now() - (g % 43200) * interval '1 minute'
    from generate_series(1, ${EVENTS}) g,
         (select array_agg(id order by email) as ids from users where email like 'mock-events-index-%') u`;
  const [{ n: seeded }] = await sql<{ n: number }[]>`select count(*)::int as n from events`;
  assert.equal(seeded, EVENTS);
  await sql`analyze events`;
  const userId = users[7].id;

  const callEnd = (uid: string) => `
    select event, metadata from events
    where user_id = '${uid}' and source = 'whatsapp'
      and event in ('notify_sent', 'whatsapp_sent_owner', 'whatsapp_undelivered_owner')
      and created_at > now() - interval '5 minutes'`;
  const callMe = (uid: string) => `
    select created_at from events
    where user_id = '${uid}' and event = 'call_me_started'
    order by created_at desc limit 1`;
  const plan = async (q: string) => {
    const rows = await sql.unsafe(`explain (format json) ${q}`);
    return (rows[0]["QUERY PLAN"] as { Plan: PlanNode }[])[0].Plan;
  };
  const text = async (q: string) => (await sql.unsafe(`explain ${q}`)).map((r) => r["QUERY PLAN"] as string).join("\n");
  const show = (label: string, t: string) => console.log(`  ${label}:\n${t.split("\n").map((l) => `    ${l}`).join("\n")}`);

  // BEFORE: Seq Scan on events, no index node on events.
  for (const [name, q] of [["call-end", callEnd(userId)], ["call-me", callMe(userId)]] as const) {
    const nodes = flatten(await plan(q));
    assert.ok(nodes.some((n) => n["Node Type"] === "Seq Scan" && n["Relation Name"] === "events"), `${name} before: Seq Scan on events (${nodes.map(describe).join(" > ")})`);
    assert.ok(!nodes.some((n) => INDEX_NODES.has(n["Node Type"])), `${name} before: no index node`);
    show(`BEFORE ${name}`, await text(q));
  }

  // The REAL migrate.mjs applies the index migration (clean env, no admin sync).
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DATABASE_URL: url!, ...clockEnv() };
  const r = spawnSync("node", [join(ROOT, "scripts/migrate.mjs")], { cwd: ROOT, env: env as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n").filter((l) => l.startsWith("[migrate]"));
  const applied = lines.filter((l) => /^\[migrate\] applied \d{4}_/.test(l));
  assert.ok(applied.some((l) => l.startsWith(`[migrate] applied ${TAG} (when `)), `the index migration is applied: ${lines.join(" | ")}`);
  const total = lines.filter((l) => /^\[migrate\] applied \d+ migration\(s\) in \d+ ms$/.test(l));
  assert.equal(total.length, 1, "one batch-duration line");
  assert.equal(total[0].split(" ")[2], String(applied.length), "its count = the applied lines");
  assert.equal(lines[lines.length - 1], "[migrate] ok");
  console.log(`  migrate: ${applied.at(-1)} … ${total[0]}`);

  const [{ def }] = await sql<{ def: string }[]>`select indexdef as def from pg_indexes where indexname = ${INDEX}`;
  assert.match(def, /ON public\.events USING btree \(user_id, event, created_at\)/);
  await sql`analyze events`;

  // AFTER: both queries plan on the index, no Seq Scan on events.
  for (const [name, q] of [["call-end", callEnd(userId)], ["call-me", callMe(userId)]] as const) {
    const nodes = flatten(await plan(q));
    assert.ok(
      nodes.some((n) => INDEX_NODES.has(n["Node Type"]) && n["Index Name"] === INDEX),
      `${name} after: an index node on ${INDEX} (${nodes.map(describe).join(" > ")})`,
    );
    assert.ok(!nodes.some((n) => n["Node Type"] === "Seq Scan" && n["Relation Name"] === "events"), `${name} after: no Seq Scan on events`);
    show(`AFTER ${name}`, await text(q));
  }

  await sql.end();
  console.log("ALL EVENTS-INDEX TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
