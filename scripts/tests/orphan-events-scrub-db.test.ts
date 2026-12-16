// #708 against a THROWAWAY Postgres, through the real code
// (lib/events/orphan-scrub-run.ts runOrphanEventsScrub): the events left
// unscrubbed by accounts deleted before #706.
//   - PRESENCE CONTROL before: the planted name / number / note / message ARE
//     in the rows;
//   - the SQL candidate filter selects EXACTLY the rows the pure decision
//     changes (edge cases included), so no unchangeable row is ever re-selected;
//   - COUNT-ONLY: the WHOLE events table (every column of every row, by id)
//     byte-identical after the run; N / M / U as expected (19 / 13 / 2);
//   - the cutoff boundary (strict <): a row 1 s before is scrubbed, rows AT and
//     1 s after are byte-identical in both modes;
//   - WRITE: tenant AND unclassified rows scrubbed + message "" (U counts the
//     unclassified); admin rows' personal keys gone, message kept (a table
//     admin name and an admin prefix family); system rows, after-cutoff rows and a live account's rows
//     byte-identical; a second run changes 0, remaining 0;
//   - the cap: 5,003 more changeable rows: count-only reports the TOTAL (5,003)
//     with "examined 5000 = the cap" and 2 passes, then they drain as 5,000,
//     the rest, then 0;
//   - the line's TOTAL = the real count of candidates, U's names = the seeded
//     unclassified names.
// Plain `npm test` skips it. Run it with:  bash scripts/orphan-events-scrub-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.test, +1555).

import assert from "node:assert/strict";

const url = process.env.ORPHAN_EVENTS_SCRUB_DB_TEST_URL;
if (!url) {
  console.log("skip: orphan events scrub DB part (no ORPHAN_EVENTS_SCRUB_DB_TEST_URL — see scripts/orphan-events-scrub-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/orphan-events-scrub-db.sh");
process.env.DATABASE_URL = url;

const LIVE = "00000000-0000-4000-8000-00000000000a";
const BEFORE = "2026-12-01T10:00:00Z";
// Around the cutoff (2026-12-15T04:14:00Z, strict <): 1 s before is in scope; AT and 1 s after are not.
const EDGE_BEFORE = "2026-12-15T04:13:59Z";
const EDGE_AT = "2026-12-15T04:14:00Z";
const AFTER = "2026-12-15T04:14:01Z";
const PLANTED = ["planted-name-8812", "+15550001234", "planted note call me Tuesday"];
const TENANT_MSG = "Client added: planted-name-8812 +15550001234";
const ADMIN_MSG = "config loaded in 120 ms (fallback: none)";

type Seed = { key: string; userId: string | null; at: string; event: string; message: string; metadata: string; changes: boolean; unclassified?: boolean };
// `changes`: what the decision must say (and the SQL filter must select) in write mode.
const SEEDS: Seed[] = [
  // tenant, personal message + metadata
  { key: "tenant", userId: null, at: BEFORE, event: "client_added", message: TENANT_MSG, metadata: JSON.stringify({ callId: "c-1", name: "planted-name-8812", fromNumber: "+15550001234", costUsd: 0.25, numericLast4: 1234 }), changes: true },
  // tenant, clean metadata, personal message only
  { key: "tenantMsgOnly", userId: null, at: BEFORE, event: "book_success", message: "Booked planted-name-8812", metadata: JSON.stringify({ callId: "c-3", durationSeconds: 60 }), changes: true },
  // admin, personal keys (numeric + nested note), diagnostic message
  { key: "admin", userId: null, at: BEFORE, event: "agent_config_loaded", message: ADMIN_MSG, metadata: JSON.stringify({ callId: "c-2", calledNumber: 15550009999, latencyMs: 120, usage: { provider: "openai", inputTokens: 900, note: "planted note call me Tuesday" } }), changes: true },
  // system: nothing personal (codes, numbers, booleans, number arrays, a nested code)
  { key: "system", userId: null, at: BEFORE, event: "voice_try_purge_failed", message: "Voice try: the cleanup step failed", metadata: JSON.stringify({ mode: "count", code: "E1", count: 3, ok: false, latencies: [1, 2], origin: { kind: "sip", n: 1 } }), changes: false },
  { key: "systemEmpty", userId: null, at: BEFORE, event: "dispatch_tick", message: "tick", metadata: "{}", changes: false },
  { key: "tenantClean", userId: null, at: BEFORE, event: "call_ended", message: "", metadata: JSON.stringify({ callId: "c-4", status: "done" }), changes: false },
  // edge cases of the scrub rule (each must be seen by BOTH the decision and the SQL filter)
  { key: "nullValue", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ callId: null }), changes: true },
  { key: "emptyArray", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ latencies: [] }), changes: true },
  { key: "stringArray", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ latencies: [1, "planted-name-8812"] }), changes: true },
  { key: "emptyNested", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ usage: {} }), changes: true },
  { key: "deepString", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ a: { b: { name: "planted-name-8812" } } }), changes: true },
  { key: "deepKeep", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ a: { b: { callId: "c-5", n: 2 } } }), changes: false },
  { key: "upperPersonal", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ CallerPHONE: 15550001234 }), changes: true },
  { key: "keepKeyNumber", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: JSON.stringify({ code: 7, status: true }), changes: false },
  { key: "topArray", userId: null, at: BEFORE, event: "dispatch_tick", message: "m", metadata: "[1]", changes: true },
  // UNCLASSIFIED names (VP/PM 15/12): the message goes too (counted in U)
  { key: "unknownName", userId: null, at: BEFORE, event: "some_future_event", message: "free text planted-name-8812", metadata: JSON.stringify({ n: 1 }), changes: true, unclassified: true },
  { key: "unclassified", userId: null, at: BEFORE, event: "worker_event_unclassified", message: "Worker said: planted-name-8812 +15550001234", metadata: JSON.stringify({ originalEvent: "some_worker_event", callId: "c-9", callerName: "planted-name-8812", n: 1 }), changes: true, unclassified: true },
  // a known ADMIN prefix family (not in the table): message kept
  { key: "adminPrefix", userId: null, at: BEFORE, event: "realtime_provider_future", message: "provider diagnostic", metadata: JSON.stringify({ n: 1 }), changes: false },
  // out of scope: after the cutoff, and a live account's
  { key: "edgeBefore", userId: null, at: EDGE_BEFORE, event: "client_added", message: TENANT_MSG, metadata: JSON.stringify({ name: "planted-name-8812", fromNumber: "+15550001234" }), changes: true },
  { key: "edgeAt", userId: null, at: EDGE_AT, event: "client_added", message: TENANT_MSG, metadata: JSON.stringify({ name: "planted-name-8812", fromNumber: "+15550001234" }), changes: false },
  { key: "after", userId: null, at: AFTER, event: "client_added", message: TENANT_MSG, metadata: JSON.stringify({ name: "planted-name-8812", fromNumber: "+15550001234" }), changes: false },
  { key: "live", userId: LIVE, at: BEFORE, event: "client_added", message: TENANT_MSG, metadata: JSON.stringify({ name: "planted-name-8812", fromNumber: "+15550001234" }), changes: false },
];

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

async function main() {
  const { sql, and, isNull, lt } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { events } = await import("../../lib/db/schema");
  const { decideOrphanEventScrub, ORPHAN_EVENTS_CUTOFF, ORPHAN_EVENTS_SCRUB_CAP, orphanEventsSummary } = await import("../../lib/events/orphan-scrub");
  const { orphanCandidateSql, runOrphanEventsScrub } = await import("../../lib/events/orphan-scrub-run");

  assert.equal(ORPHAN_EVENTS_CUTOFF.toISOString(), "2026-12-15T04:14:00.000Z");
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${LIVE}, 'live@orphan.example.test', 'x', 'user')`);
  const ids: Record<string, string> = {};
  for (const s of SEEDS) {
    const [row] = (await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
      VALUES (${s.userId}, 'web', ${s.event}, ${s.message}, ${s.metadata}::jsonb, ${s.at}::timestamptz) RETURNING id::text AS id`)) as unknown as Array<{ id: string }>;
    ids[s.key] = row!.id;
  }

  type Snap = { id: string; user_id: string | null; level: string; source: string; event: string; message: string; m: string; created_at: string };
  const snapshot = async () =>
    (await db.execute(
      sql`SELECT id::text, user_id::text, level, source, event, message, metadata::text AS m, created_at::text FROM events ORDER BY id`,
    )) as unknown as Snap[];
  const byKey = (rows: Snap[], key: string) => rows.find((r) => r.id === ids[key])!;

  // ── PRESENCE before ─────────────────────────────────────────────────────
  const before = await snapshot();
  assert.equal(before.length, SEEDS.length);
  for (const k of ["tenant", "edgeBefore", "edgeAt", "after", "live", "unclassified"]) for (const p of PLANTED.slice(0, 2)) assert.ok((byKey(before, k).message + byKey(before, k).m).includes(p), `sensor: « ${p} » IS in ${k} before`);
  assert.ok(byKey(before, "admin").m.includes("15550009999") && byKey(before, "admin").m.includes(PLANTED[2]), "sensor: the admin row's numeric number + nested note ARE there before");
  assert.equal(byKey(before, "admin").message, ADMIN_MSG);
  ok(`presence: ${SEEDS.length} rows seeded, planted values present`);

  // ── the SQL filter ≡ the decision ───────────────────────────────────────
  const scope = and(isNull(events.userId), lt(events.createdAt, ORPHAN_EVENTS_CUTOFF));
  const inScope = await db.select({ id: events.id, userId: events.userId, createdAt: events.createdAt, eventName: events.event, message: events.message, metadata: events.metadata }).from(events).where(scope);
  const jsSet = inScope.filter((r) => decideOrphanEventScrub(r) !== null).map((r) => r.id).sort();
  const sqlSet = (await db.select({ id: events.id }).from(events).where(and(scope, orphanCandidateSql()))).map((r) => r.id).sort();
  const expectedSet = SEEDS.filter((s) => s.changes).map((s) => ids[s.key]!).sort();
  const name = (list: string[]) => list.map((i) => SEEDS.find((s) => ids[s.key] === i)?.key ?? i);
  assert.deepEqual(name(jsSet), name(expectedSet), "the decision changes exactly the expected rows");
  assert.deepEqual(name(sqlSet), name(expectedSet), "the SQL filter selects exactly the rows the decision changes");
  ok(`SQL candidate filter ≡ decision on every seeded case (${expectedSet.length} change, ${inScope.length - expectedSet.length} in scope unchanged)`);

  // ── COUNT-ONLY ──────────────────────────────────────────────────────────
  const inScopeCount = SEEDS.filter((s) => s.userId === null && Date.parse(s.at) < ORPHAN_EVENTS_CUTOFF.getTime()).length;
  const unclassifiedCount = SEEDS.filter((s) => s.changes && s.unclassified).length;
  // Pinned: 19 in scope, 13 change, 2 of them unclassified.
  assert.deepEqual([inScopeCount, expectedSet.length, unclassifiedCount], [19, 13, 2], "the seed's expected N / M / U");
  const counted = await runOrphanEventsScrub("count");
  const UNCLASSIFIED_NAMES = ["some_future_event", "worker_event_unclassified"];
  assert.deepEqual(SEEDS.filter((s) => s.changes && s.unclassified).map((s) => s.event).sort(), UNCLASSIFIED_NAMES, "the seeded unclassified names");
  assert.equal(counted.state, "counted");
  const { unclassifiedNames: countedNames, ...countedRest } = counted as Extract<typeof counted, { state: "counted" }>;
  // total = the REAL count of candidate rows in the seed (the SQL set above), not N.
  assert.deepEqual(countedRest, { state: "counted", examined: inScopeCount, wouldChange: expectedSet.length, unclassified: unclassifiedCount, total: sqlSet.length });
  assert.equal(sqlSet.length, 13);
  assert.deepEqual([...countedNames].sort(), UNCLASSIFIED_NAMES, "U's names = the seeded unclassified names");
  assert.equal(orphanEventsSummary(counted), "orphan events to scrub: 13 in scope (would change 13, of which unclassified: 2 [some_future_event, worker_event_unclassified]; ~1 daily pass at 5000/run)");
  assert.deepEqual(await snapshot(), before, "count-only: the WHOLE events table byte-identical");
  ok(`count-only: « ${orphanEventsSummary(counted)} », the events table byte-identical`);

  // ── WRITE ───────────────────────────────────────────────────────────────
  const wrote = await runOrphanEventsScrub("on");
  assert.equal(wrote.state, "scrubbed");
  const { unclassifiedNames: wroteNames, ...wroteRest } = wrote as Extract<typeof wrote, { state: "scrubbed" }>;
  assert.deepEqual(wroteRest, { state: "scrubbed", changed: expectedSet.length, unclassified: unclassifiedCount, remaining: 0 });
  assert.deepEqual([...wroteNames].sort(), UNCLASSIFIED_NAMES, "write mode: U's names = the seeded unclassified names");
  assert.equal(orphanEventsSummary(wrote), "orphan events scrubbed: 13 (of which unclassified: 2 [some_future_event, worker_event_unclassified]; remaining: 0)");
  const after = await snapshot();
  const t = byKey(after, "tenant");
  assert.equal(t.message, "", "tenant: message blanked");
  assert.deepEqual(JSON.parse(t.m), { callId: "c-1", costUsd: 0.25 }, "tenant: metadata scrubbed");
  assert.equal(byKey(after, "tenantMsgOnly").message, "");
  assert.equal(byKey(after, "tenantMsgOnly").m, byKey(before, "tenantMsgOnly").m, "tenant with clean metadata: metadata bytes kept");
  const a = byKey(after, "admin");
  assert.equal(a.message, ADMIN_MSG, "admin: message KEPT");
  assert.deepEqual(JSON.parse(a.m), { callId: "c-2", latencyMs: 120, usage: { provider: "openai", inputTokens: 900 } }, "admin: personal keys gone");
  const eb = byKey(after, "edgeBefore");
  assert.ok(eb.message === "" && !eb.m.includes("planted-name-8812"), "1 s before the cutoff: scrubbed");
  for (const k of ["edgeAt", "after"]) assert.deepEqual(byKey(after, k), byKey(before, k), `${k}: at / after the cutoff, byte-identical`);
  const un = byKey(after, "unclassified");
  assert.equal(un.message, "", "unclassified (intake wrapper): message blanked");
  assert.deepEqual(JSON.parse(un.m), { callId: "c-9", n: 1 }, "unclassified: metadata scrubbed (originalEvent too: not a keep key)");
  assert.equal(byKey(after, "unknownName").message, "", "unknown name: message blanked");
  assert.equal(byKey(after, "unknownName").m, byKey(before, "unknownName").m, "unknown name with clean metadata: metadata bytes kept");
  assert.equal(byKey(after, "adminPrefix").message, "provider diagnostic", "admin prefix family: message kept");
  for (const k of ["nullValue", "emptyArray", "stringArray", "emptyNested", "deepString", "upperPersonal", "topArray"]) {
    assert.equal(byKey(after, k).message, "m", `${k}: admin-class message kept`);
    assert.notEqual(byKey(after, k).m, byKey(before, k).m, `${k}: metadata scrubbed`);
  }
  for (const s of SEEDS.filter((x) => !x.changes)) assert.deepEqual(byKey(after, s.key), byKey(before, s.key), `${s.key}: byte-identical`);
  for (const r of after) {
    const s = SEEDS.find((x) => ids[x.key] === r.id)!;
    const b = byKey(before, s.key);
    assert.deepEqual([r.user_id, r.level, r.source, r.event, r.created_at], [b.user_id, b.level, b.source, b.event, b.created_at], `${s.key}: other columns untouched`);
  }
  ok(`write: « ${orphanEventsSummary(wrote)} »; tenant + unclassified scrubbed + "", admin keys gone + message kept; system / after-cutoff / live byte-identical`);

  const again = await runOrphanEventsScrub("on");
  assert.deepEqual(again, { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [] });
  assert.deepEqual(await snapshot(), after, "a second run rewrites nothing");
  ok(`idempotent: « ${orphanEventsSummary(again)} », table unchanged`);

  // ── the cap: a backlog drains, then 0 ───────────────────────────────────
  const extra = ORPHAN_EVENTS_SCRUB_CAP + 3;
  await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
    SELECT NULL, 'web', 'client_added', 'Client added: planted-name-8812', '{"name":"planted-name-8812"}'::jsonb, ${BEFORE}::timestamptz FROM generate_series(1, ${extra})`);
  // Count-only over a backlog bigger than the cap: N is the cap (a sample), the TOTAL is the real backlog.
  const big = await runOrphanEventsScrub("count");
  assert.ok(big.state === "counted");
  assert.equal(big.examined, ORPHAN_EVENTS_SCRUB_CAP, "N = the cap");
  assert.equal(big.total, extra, "the total = every candidate, beyond the cap");
  assert.ok(big.wouldChange >= ORPHAN_EVENTS_SCRUB_CAP - SEEDS.length && big.wouldChange <= ORPHAN_EVENTS_SCRUB_CAP, `M within the sample (${big.wouldChange})`);
  assert.equal(big.unclassified, 0);
  assert.equal(
    orphanEventsSummary(big),
    `orphan events to scrub: ${extra} in scope (examined ${ORPHAN_EVENTS_SCRUB_CAP} = the cap, would change ${big.wouldChange} of them, of which unclassified: 0; ~2 daily passes at ${ORPHAN_EVENTS_SCRUB_CAP}/run)`,
  );
  ok(`count-only beyond the cap: « ${orphanEventsSummary(big)} »`);
  assert.deepEqual(await runOrphanEventsScrub("on"), { state: "scrubbed", changed: ORPHAN_EVENTS_SCRUB_CAP, unclassified: 0, remaining: 3, unclassifiedNames: [] });
  assert.deepEqual(await runOrphanEventsScrub("on"), { state: "scrubbed", changed: 3, unclassified: 0, remaining: 0, unclassifiedNames: [] });
  assert.deepEqual(await runOrphanEventsScrub("on"), { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [] });
  const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM events WHERE message LIKE '%planted-name-8812%' OR metadata::text LIKE '%planted-name-8812%'`)) as unknown as Array<{ n: number }>;
  // Left on purpose: the rows at / after the cutoff and the live account's row (out of scope).
  assert.equal(n, 3, "only the out-of-scope rows still carry the planted name");
  ok(`cap: ${extra} more rows drain as ${ORPHAN_EVENTS_SCRUB_CAP} + 3, then 0`);

  console.log(`orphan-events-scrub-db: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
