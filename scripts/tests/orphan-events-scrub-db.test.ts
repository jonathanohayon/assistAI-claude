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
//     with "examined 5000 = the cap" and 2 passes, then ONE write run drains
//     them in 2 passes (5,000 + 3), then a run changes 0;
//   - (VP 17/12) WRITE every hour, COUNT-ONLY at its hour only (the hook);
//     KEYSET: a row re-dirtied after its write (a trigger) is never re-read
//     by a later pass of the same run; the BUDGET (injected clock): 45 s of
//     passes, then the route's 60 s from its start, each stop + its admin
//     line (« BUDGET HIT »); a CUT inside a statement (a trigger raises on
//     one row mid-chunk: that whole chunk untouched, the earlier one fully
//     scrubbed) and between chunks: the next run finishes; the drained scope
//     is a NO-OP: one read, no UPDATE statement (a statement-level trigger
//     counts them), no count, its duration MEASURED and printed; every write
//     run logs ONE admin line orphan_events_scrub_run;
//   - the DRAINED MARKER (app_settings, key = the cutoff's): recorded by a run
//     whose first pass is empty; then an hourly run = ONE key read, no events
//     read (MEASURED, printed); the 04 UTC re-verify ignores it and reads the
//     whole scope (MEASURED, printed with the in-scope row count: the
//     once-a-day cost); candidates found there → the marker CLEARED, rows
//     scrubbed; another cutoff's marker is never read;
//   - (#818) the tenant_event_without_account count of the last 24 h, by
//     originalEvent: 2 rows (2 names) in the window + 1 older → exactly the
//     two, on the count line and the write run's admin line; none → 0; its
//     query plan uses events_user_event_created_idx.
//   - SCOPE B / T (VP 17/12, CUTOFF2 = 2026-12-17T05:20:00Z): user-less tenant /
//     unclassified (+ audit) rows in [CUTOFF, CUTOFF2) and tenant_deleted rows of
//     the old shape (on the admin's row, any date): SQL ≡ decision per scope,
//     the scopes disjoint; count-only counts each (table byte-identical);
//     write cleans exactly them (admin B-window rows, rows at / after CUTOFF2,
//     current tenant_deleted, admin_subscription_set byte-identical); a 2nd
//     run records B's / T's own markers, a 3rd is drained on all three; the
//     admin line carries each scope's part; the B / T count plans printed;
//     T's scan time: « (scan N ms) » (a non-negative integer) on the 04
//     count line and on the re-verify's T part, scanMs in its metadata.
//     (The A-scope seeds AT / after CUTOFF are admin-class since scope B:
//     a tenant row there is B's now.)
// Test-only: seeding pre-cutoff rows AFTER the scope drained is something
// prod cannot do (the scope is closed), so seed() also deletes the marker
// (reopen()), as the 04 re-verify would on finding them.
//   - the line's TOTAL = the real count of candidates, U's names = the seeded
//     unclassified names.
// Plain `npm test` skips it. Run it with:  bash scripts/orphan-events-scrub-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (example.test, +1555).

import assert from "node:assert/strict";

import type { OrphanEventsScrubbed, OrphanEventsScrubResult, OrphanEventsWriteRun, OrphanScrubWriteOps } from "../../lib/events/orphan-scrub";

// No network, before any driver is imported (the drivers load in main()); an attempt FAILS the suite at the end.
let networkAttempts = 0;
globalThis.fetch = (async () => {
  networkAttempts++;
  throw new Error("network is disabled in this test");
}) as typeof fetch;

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
  // ADMIN-class (scope B, CUTOFF <= created < CUTOFF2, takes TENANT rows there): the personal keys A WOULD drop if its bound let them in.
  { key: "edgeAt", userId: null, at: EDGE_AT, event: "agent_config_loaded", message: TENANT_MSG, metadata: JSON.stringify({ name: "planted-name-8812", fromNumber: "+15550001234" }), changes: false },
  { key: "after", userId: null, at: AFTER, event: "agent_config_loaded", message: TENANT_MSG, metadata: JSON.stringify({ name: "planted-name-8812", fromNumber: "+15550001234" }), changes: false },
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
  const { accountlessTenantEventsPart, decideOrphanEventScrub, ORPHAN_EVENTS_CUTOFF, ORPHAN_EVENTS_CUTOFF2, ORPHAN_EVENTS_SCRUB_CAP, ORPHAN_EVENTS_SCRUB_HOUR_UTC, ORPHAN_SCOPE_LABELS, orphanEventsSummary, orphanScopeDrainedKey, orphanScrubDrainedKey, orphanScrubRunLine } = await import("../../lib/events/orphan-scrub");
  const { accountlessTenantEventsQuery, countAccountlessTenantEvents, orphanCandidateSql, orphanEventsScrubHook, orphanScopeSql, orphanScrubDbOps, runOrphanEventsScrub } = await import("../../lib/events/orphan-scrub-run");
  const LA = ORPHAN_SCOPE_LABELS.A;
  const LB = ORPHAN_SCOPE_LABELS.B;
  const LT = ORPHAN_SCOPE_LABELS.T;
  /** The B / T parts of a count line while both are empty. */
  // T's count is timed on the 04 line (« (scan N ms) », VP 18/12): the expected part takes the run's own scanTMs.
  const BT0 = (scanTMs: number | null | undefined) => `; ${LB}: 0 in scope; ${LT}: 0 in scope (scan ${scanTMs} ms)`;
  /** The B / T parts of a write summary while both changed nothing. */
  const BT_DONE = `; ${LB}: 0 (of which unclassified: 0; remaining: 0); ${LT}: 0 (of which unclassified: 0; remaining: 0)`;

  assert.equal(ORPHAN_EVENTS_CUTOFF.toISOString(), "2026-12-15T04:14:00.000Z");
  // A write run's admin line (created now()) must be OUT of scope, or the run would scrub its own lines.
  assert.ok(Date.now() > ORPHAN_EVENTS_CUTOFF.getTime(), "the suite clock is after the cutoff");
  /** A write result without its wall-clock fields (elapsedMs, routeElapsedMs), for exact comparisons. */
  /** Scope A's run within a write run (the sections before scope B assert A; B / T are asserted in their own section). */
  const A = (r: OrphanEventsScrubResult): OrphanEventsScrubbed => {
    assert.equal(r.state, "scrubbed");
    return (r as OrphanEventsWriteRun).scopes.A;
  };
  /** Scope A's run (a whole write run, or A's run already taken out of one) without its wall-clock fields. */
  const stable = (r: OrphanEventsScrubResult | OrphanEventsScrubbed) => {
    // The marker (with its wall-clock time) and the verify flag are asserted apart, where they matter.
    const { elapsedMs, routeElapsedMs, verify: _verify, marker: _marker, scope: _scope, scanMs, ...rest } = ("scopes" in r || r.state !== "scrubbed" ? A(r as OrphanEventsScrubResult) : r) as OrphanEventsScrubbed & { scanMs?: number };
    assert.ok(elapsedMs >= 0 && routeElapsedMs >= elapsedMs, "the times are measured");
    // T's scan time (VP 18/12) rides on every scope's result: measured, whole ms; asserted apart.
    assert.ok(scanMs === undefined || (Number.isInteger(scanMs) && scanMs >= 0), "scanMs is whole ms");
    return rest;
  };
  const MARKER_KEY = orphanScrubDrainedKey();
  const markerValue = async () =>
    ((await db.execute(sql`SELECT value FROM app_settings WHERE key = ${MARKER_KEY}`)) as unknown as Array<{ value: string }>)[0]?.value ?? null;
  /** Test-only: rows were planted in the (closed) scope after it drained: drop its marker. */
  const reopen = async () => {
    await db.execute(sql`DELETE FROM app_settings WHERE key = ${MARKER_KEY}`);
  };
  const RUN_EVENT = "orphan_events_scrub_run";
  /** The accountless part when there is none (every line before the #818 section). */
  const NO_ACC = "; tenant events written without an account (last 24 h): 0";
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
      // The write runs' own admin lines (orphan_events_scrub_run, out of scope) are checked apart.
      sql`SELECT id::text, user_id::text, level, source, event, message, metadata::text AS m, created_at::text FROM events WHERE event <> ${RUN_EVENT} ORDER BY id`,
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
  const { unclassifiedNames: countedNames, accountless: countedAccountless, scanTMs: countedScan, ...countedRest } = counted as Extract<typeof counted, { state: "counted" }>;
  assert.ok(Number.isInteger(countedScan) && countedScan! >= 0, "T's count timed (whole ms)");
  assert.deepEqual(countedAccountless, { total: 0, byName: [] }, "no accountless tenant event yet");
  // total = the REAL count of candidate rows in the seed (the SQL set above), not N.
  assert.deepEqual(countedRest, { state: "counted", examined: inScopeCount, wouldChange: expectedSet.length, unclassified: unclassifiedCount, total: sqlSet.length, totalB: 0, totalT: 0 });
  assert.equal(sqlSet.length, 13);
  assert.deepEqual([...countedNames].sort(), UNCLASSIFIED_NAMES, "U's names = the seeded unclassified names");
  assert.equal(orphanEventsSummary(counted), `orphan events to scrub: ${LA}: 13 in scope (would change 13, of which unclassified: 2 [some_future_event, worker_event_unclassified]; when on: ~1 pass of 5000, up to 12 per hourly run: ~1 hourly run)${BT0(countedScan)}` + NO_ACC);
  assert.deepEqual(await snapshot(), before, "count-only: the WHOLE events table byte-identical");
  ok(`count-only: « ${orphanEventsSummary(counted)} », the events table byte-identical`);

  // ── WRITE ───────────────────────────────────────────────────────────────
  const adminLines = async () =>
    (await db.execute(
      sql`SELECT level, message, metadata::text AS m, user_id::text AS user_id, created_at FROM events WHERE event = ${RUN_EVENT} ORDER BY created_at, id`,
    )) as unknown as Array<{ level: string; message: string; m: string; user_id: string | null }>;
  /** The ONE admin line the last write run logged (exactly one new line since `before`). */
  const newLine = async (beforeCount: number) => {
    const lines = await adminLines();
    assert.equal(lines.length, beforeCount + 1, "ONE admin line per write run");
    return lines.at(-1)!;
  };
  /**
   * A write run's admin line carries each scope's part (" | "); the A-scope
   * sections compare its A part, as the line read before scope B: the head,
   * A's part, then the accountless part. B / T: their own section.
   */
  const aLine = (m: string) => {
    const head = /^Orphan events scrub \(write(?:, daily re-verify)?\): /.exec(m);
    assert.ok(head, m);
    const rest = m.slice(head[0].length);
    const iB = rest.indexOf(` | ${LB}: `);
    const iT = rest.indexOf(` | ${LT}: `);
    const iAcc = rest.lastIndexOf("; tenant events written without an account");
    assert.ok(rest.startsWith(`${LA}: `) && iB > 0 && iT > iB && iAcc > iT, `each scope's part, in order: ${m}`);
    return head[0] + rest.slice(LA.length + 2, iB) + rest.slice(iAcc);
  };
  const wrote = await runOrphanEventsScrub("on");
  assert.equal(wrote.state, "scrubbed");
  const { unclassifiedNames: wroteNames, ...wroteRest } = stable(wrote);
  assert.deepEqual(wroteRest, { state: "scrubbed", changed: expectedSet.length, unclassified: unclassifiedCount, remaining: 0, passes: 1, stoppedBy: null });
  {
    const line = await newLine(0);
    assert.equal(aLine(line.message), orphanScrubRunLine(A(wrote)) + NO_ACC);
    assert.match(aLine(line.message), /^Orphan events scrub \(write\): 13 rows changed in \d+ ms over 1 pass \(remaining: 0\); tenant events written without an account \(last 24 h\): 0$/);
    assert.equal(line.level, "info");
    assert.equal(line.user_id, null, "no account on the line");
    assert.deepEqual(Object.keys(JSON.parse(line.m)).sort(), ["accountless", "changed", "elapsedMs", "overBudget", "passes", "routeElapsedMs", "scopes", "stoppedBy", "verify"], "counts, times and the scopes only");
    assert.deepEqual(Object.keys(JSON.parse(line.m).scopes).sort(), ["A", "B", "T"]);
  }
  assert.deepEqual([...wroteNames].sort(), UNCLASSIFIED_NAMES, "write mode: U's names = the seeded unclassified names");
  assert.equal(orphanEventsSummary(wrote), `orphan events scrubbed: ${LA}: 13 (of which unclassified: 2 [some_future_event, worker_event_unclassified]; remaining: 0)${BT_DONE}`);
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
  assert.deepEqual(stable(again), { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 1, stoppedBy: null });
  assert.deepEqual(await snapshot(), after, "a second run rewrites nothing");
  assert.equal(A(again).marker.action, "recorded", "its empty first pass records the drained marker");
  assert.equal(await markerValue(), A(again).marker.at, "the marker row is in app_settings under the cutoff's key");
  ok(`idempotent: « ${orphanEventsSummary(again)} », table unchanged`);

  // ── the cap: a backlog drains, then 0 ───────────────────────────────────
  const extra = ORPHAN_EVENTS_SCRUB_CAP + 3;
  await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
    SELECT NULL, 'web', 'client_added', 'Client added: planted-name-8812', '{"name":"planted-name-8812"}'::jsonb, ${BEFORE}::timestamptz FROM generate_series(1, ${extra})`);
  await reopen();
  // Count-only over a backlog bigger than the cap: N is the cap (a sample), the TOTAL is the real backlog.
  const big = await runOrphanEventsScrub("count");
  assert.ok(big.state === "counted");
  assert.equal(big.examined, ORPHAN_EVENTS_SCRUB_CAP, "N = the cap");
  assert.equal(big.total, extra, "the total = every candidate, beyond the cap");
  assert.ok(big.wouldChange >= ORPHAN_EVENTS_SCRUB_CAP - SEEDS.length && big.wouldChange <= ORPHAN_EVENTS_SCRUB_CAP, `M within the sample (${big.wouldChange})`);
  assert.equal(big.unclassified, 0);
  assert.equal(
    orphanEventsSummary(big),
    `orphan events to scrub: ${LA}: ${extra} in scope (examined ${ORPHAN_EVENTS_SCRUB_CAP} = the cap, would change ${big.wouldChange} of them, of which unclassified: 0; when on: ~2 passes of ${ORPHAN_EVENTS_SCRUB_CAP}, up to 12 per hourly run: ~1 hourly run)${BT0((big as { scanTMs?: number }).scanTMs)}${NO_ACC}`,
  );
  ok(`count-only beyond the cap: « ${orphanEventsSummary(big)} »`);
  // ONE write run: 2 passes (5,000, then the 3 past the keyset cursor), remaining 0; then a run changes 0.
  assert.deepEqual(stable(await runOrphanEventsScrub("on")), { state: "scrubbed", changed: extra, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 2, stoppedBy: null });
  assert.deepEqual(stable(await runOrphanEventsScrub("on")), { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 1, stoppedBy: null });
  const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM events WHERE message LIKE '%planted-name-8812%' OR metadata::text LIKE '%planted-name-8812%'`)) as unknown as Array<{ n: number }>;
  // Left on purpose: the rows at / after the cutoff and the live account's row (out of scope).
  assert.equal(n, 3, "only the out-of-scope rows still carry the planted name");
  ok(`cap: ${extra} more rows drain in ONE run of 2 passes (${ORPHAN_EVENTS_SCRUB_CAP} + 3), then 0`);

  // ── helpers for the write-mode parts ───────────────────────────────────
  /** Plants n changeable rows; `keepMarker` leaves the drained marker in place (the re-verify test). */
  const seed = async (n: number, keepMarker = false) => {
    await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
      SELECT NULL, 'web', 'client_added', 'Client added: planted-name-8812', '{"name":"planted-name-8812"}'::jsonb, ${BEFORE}::timestamptz FROM generate_series(1, ${n})`);
    if (!keepMarker) await reopen();
  };
  /** The candidates, in the passes' order (ORDER BY id). */
  const candidateIds = async () => (await orphanScrubDbOps.selectPass(null, 1_000_000)).map((r) => r.id);
  type Row3 = { id: string; message: string; m: string };
  const rowsById = async (list: string[]) => {
    const got = (await db.execute(sql`SELECT id::text, message, metadata::text AS m FROM events WHERE id::text IN (${sql.join(list.map((i) => sql`${i}`), sql`, `)})`)) as unknown as Row3[];
    const m = new Map(got.map((r) => [r.id, r]));
    return list.map((i) => m.get(i)!);
  };
  const scrubbedRow = (r: Row3) => r.message === "" && r.m === "{}";
  /** The real DB operations, observed: every select / UPDATE statement / count; optional cut and clock. */
  const spy = (o: { cutAtUpdate?: number; perPassMs?: number; clock?: { t: number } } = {}) => {
    const log = { selects: [] as Array<{ afterId: string | null; ids: string[] }>, updates: [] as number[], counts: 0, markerReads: 0 };
    const ops: OrphanScrubWriteOps = {
      selectPass: async (afterId, limit) => {
        if (o.clock) o.clock.t += o.perPassMs ?? 0;
        const rows = await orphanScrubDbOps.selectPass(afterId, limit);
        log.selects.push({ afterId, ids: rows.map((r) => r.id) });
        return rows;
      },
      updateChunk: async (chunk) => {
        log.updates.push(chunk.length);
        if (o.cutAtUpdate === log.updates.length) throw new Error("simulated cut");
        return orphanScrubDbOps.updateChunk(chunk);
      },
      countRemaining: async () => {
        log.counts++;
        return orphanScrubDbOps.countRemaining();
      },
      readMarker: async (key) => {
        log.markerReads++;
        return orphanScrubDbOps.readMarker(key);
      },
      recordMarker: (key, at) => orphanScrubDbOps.recordMarker(key, at),
      clearMarker: (key) => orphanScrubDbOps.clearMarker(key),
    };
    return { ops, log };
  };
  const isCut = (e: unknown) => /simulated cut/.test(`${(e as Error)?.message} ${((e as { cause?: Error })?.cause)?.message}`);

  // ── the hourly gate (the hook): WRITE every hour, COUNT-ONLY its hour only ──
  {
    const at = (h: number) => new Date(`2026-12-16T${String(h).padStart(2, "0")}:10:00.000Z`);
    const other = (ORPHAN_EVENTS_SCRUB_HOUR_UTC + 7) % 24;
    try {
      process.env.ORPHAN_EVENTS_SCRUB = "on";
      // The scope is drained and its marker set (the cap section's last run): the hourly write run reads nothing else.
      const h = await orphanEventsScrubHook.run(at(other), Date.now());
      assert.deepEqual(stable(h), { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 0, stoppedBy: null }, "write runs at another hour");
      assert.deepEqual([A(h).verify, A(h).marker.action], [false, "drained"]);
      // The write run AT the count hour is the daily re-verify: it reads the scope despite the marker.
      const v = await orphanEventsScrubHook.run(at(ORPHAN_EVENTS_SCRUB_HOUR_UTC), Date.now());
      assert.deepEqual([stable(v).passes, A(v).verify, A(v).marker.action], [1, true, "recorded"], "04 UTC write: the re-verify");
      delete process.env.ORPHAN_EVENTS_SCRUB;
      assert.deepEqual(await orphanEventsScrubHook.run(at(other), Date.now()), { state: "skipped" }, "count-only skips another hour");
      assert.equal((await orphanEventsScrubHook.run(at(ORPHAN_EVENTS_SCRUB_HOUR_UTC), Date.now())).state, "counted", "count-only runs at its hour");
    } finally {
      delete process.env.ORPHAN_EVENTS_SCRUB;
    }
    ok(`gate: write at ${other} UTC, count-only skipped there and run at ${ORPHAN_EVENTS_SCRUB_HOUR_UTC} UTC`);
  }

  // ── KEYSET: a later pass never re-reads a row this run selected ─────────
  {
    await seed(ORPHAN_EVENTS_SCRUB_CAP + 3);
    const cand = await candidateIds();
    assert.equal(cand.length, ORPHAN_EVENTS_SCRUB_CAP + 3);
    // The FIRST row in id order is re-dirtied after its write (a concurrent writer): still a candidate after pass 1.
    await db.execute(sql.raw(`CREATE FUNCTION test_sticky() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id = '${cand[0]}'::uuid THEN NEW.message := OLD.message; END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER test_sticky BEFORE UPDATE ON events FOR EACH ROW EXECUTE FUNCTION test_sticky()`));
    const k = spy();
    const r = stable(await runOrphanEventsScrub("on", { ops: k.ops }));
    await db.execute(sql.raw(`DROP TRIGGER test_sticky ON events`));
    await db.execute(sql.raw(`DROP FUNCTION test_sticky()`));
    assert.equal(k.log.selects.length, 2, "2 passes");
    assert.equal(k.log.selects[1]!.afterId, k.log.selects[0]!.ids.at(-1), "pass 2 starts after pass 1's last id");
    const all = k.log.selects.flatMap((x) => x.ids);
    assert.equal(new Set(all).size, all.length, "no pass re-reads a row this run already selected");
    assert.ok(!k.log.selects[1]!.ids.includes(cand[0]!), "the re-dirtied row is NOT re-read by pass 2");
    assert.deepEqual(r, { state: "scrubbed", changed: ORPHAN_EVENTS_SCRUB_CAP + 3, unclassified: 0, remaining: 1, unclassifiedNames: [], passes: 2, stoppedBy: null }, "each row written once; the re-dirtied one left for the next run");
    assert.equal(k.log.counts, 1, "remaining counted ONCE");
    assert.deepEqual(k.log.updates, [...Array(10).fill(500), 3], "≤ 500-row statements");
    assert.deepEqual(stable(await runOrphanEventsScrub("on")), { state: "scrubbed", changed: 1, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 1, stoppedBy: null }, "the next run takes it");
    ok("keyset: 2 passes, disjoint and ascending, a re-dirtied row not re-read within the run; 500-row statements; remaining counted once");
  }

  // ── the BUDGET (injected clock), each stop with its admin line ───────────
  {
    await seed(5 * ORPHAN_EVENTS_SCRUB_CAP);
    const clock = { t: 1_000_000_000 };
    let lines = (await adminLines()).length;
    // 25 s a pass: 2 passes (50 s ≥ 45 s), the 3rd never starts.
    const a = await runOrphanEventsScrub("on", { ops: spy({ clock, perPassMs: 25_000 }).ops, clock: () => clock.t, routeStartMs: clock.t });
    assert.deepEqual(stable(a), { state: "scrubbed", changed: 10_000, unclassified: 0, remaining: 15_000, unclassifiedNames: [], passes: 2, stoppedBy: "scrub-time" });
    const la = await newLine(lines++);
    assert.equal(aLine(la.message), `Orphan events scrub (write): 10000 rows changed in 50000 ms over 2 passes (remaining: 15000); BUDGET HIT: stopped after 45000 ms of passes${NO_ACC}`);
    assert.equal(la.level, "warn");
    // The route already ran 58 s before the step: 1 s a pass → 2 passes, then the route's 60 s stops the 3rd.
    const b = await runOrphanEventsScrub("on", { ops: spy({ clock, perPassMs: 1000 }).ops, clock: () => clock.t, routeStartMs: clock.t - 58_000 });
    assert.deepEqual(stable(b), { state: "scrubbed", changed: 10_000, unclassified: 0, remaining: 5000, unclassifiedNames: [], passes: 2, stoppedBy: "route-time" });
    const lb = await newLine(lines++);
    assert.equal(aLine(lb.message), `Orphan events scrub (write): 10000 rows changed in 2000 ms over 2 passes (remaining: 5000); BUDGET HIT: the route had run 60000 ms (budget 60000 ms), no new pass started${NO_ACC}`);
    // The rest drains without a budget note.
    assert.deepEqual(stable(await runOrphanEventsScrub("on")), { state: "scrubbed", changed: 5000, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 2, stoppedBy: null });
    const lc = await newLine(lines++);
    assert.ok(!/BUDGET|OVER/.test(lc.message) && lc.level === "info", "under budget: no budget note");
    ok("budget: 45 s of passes, then the route's 60 s from its start: each stops the next pass, its line says BUDGET HIT (warn); the rest drains");
  }

  // ── a CUT anywhere leaves every row fully scrubbed or untouched ─────────
  {
    // INSIDE a statement: a trigger raises on the 750th candidate (mid chunk 2 of pass 1).
    await seed(1200);
    const cand = await candidateIds();
    assert.equal(cand.length, 1200);
    const before = await rowsById(cand);
    assert.ok(before.every((r) => r.message.includes("planted-name-8812")), "presence: the planted values are there");
    await db.execute(sql.raw(`CREATE FUNCTION test_cut() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id = '${cand[749]}'::uuid THEN RAISE EXCEPTION 'simulated cut'; END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER test_cut BEFORE UPDATE ON events FOR EACH ROW EXECUTE FUNCTION test_cut()`));
    await assert.rejects(runOrphanEventsScrub("on"), isCut, "the cut surfaces");
    await db.execute(sql.raw(`DROP TRIGGER test_cut ON events`));
    await db.execute(sql.raw(`DROP FUNCTION test_cut()`));
    const mid = await rowsById(cand);
    assert.ok(mid.slice(0, 500).every(scrubbedRow), "chunk 1 (committed): fully scrubbed");
    assert.deepEqual(mid.slice(500), before.slice(500), "chunk 2 (cut mid-statement) and chunk 3: byte-identical, no half-written row");
    const next = stable(await runOrphanEventsScrub("on"));
    assert.deepEqual([next.changed, next.remaining], [700, 0], "the next run continues: 700, then 0");
    assert.ok((await rowsById(cand)).every(scrubbedRow));

    // BETWEEN statements: the process stops before the 3rd statement.
    await seed(1500);
    const c2 = await candidateIds();
    const b2 = await rowsById(c2);
    await assert.rejects(runOrphanEventsScrub("on", { ops: spy({ cutAtUpdate: 3 }).ops }), isCut);
    const m2 = await rowsById(c2);
    assert.ok(m2.slice(0, 1000).every(scrubbedRow), "the 2 committed statements stay written (autocommit, not one transaction)");
    assert.deepEqual(m2.slice(1000), b2.slice(1000), "the rest untouched");
    assert.deepEqual([stable(await runOrphanEventsScrub("on")).changed, (await candidateIds()).length], [500, 0], "the next run finishes");
    ok("cut: mid-statement (chunk all-or-nothing) and between statements (earlier chunks kept): the next run continues to 0");
  }

  // ── the drained scope: the hourly NO-OP (the marker: ONE key read) and the daily re-verify, measured ──
  {
    await db.execute(sql.raw(`CREATE TABLE test_update_statements (n int)`));
    await db.execute(sql.raw(`CREATE FUNCTION test_count_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO test_update_statements VALUES (1); RETURN NULL; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER test_count_update AFTER UPDATE ON events FOR EACH STATEMENT EXECUTE FUNCTION test_count_update()`));
    const statements = async () => Number(((await db.execute(sql`SELECT count(*)::int AS n FROM test_update_statements`)) as unknown as Array<{ n: number }>)[0]!.n);
    // Presence control: a run with work IS seen issuing UPDATE statements.
    await seed(3);
    assert.equal(stable(await runOrphanEventsScrub("on")).changed, 3);
    assert.equal(await statements(), 1, "sensor: a write run's UPDATE statement is counted");
    await db.execute(sql`DELETE FROM test_update_statements`);
    assert.equal(await markerValue(), null, "no marker yet (the last run's first pass had rows)");
    const [{ n: inScopeRows }] = (await db.execute(sql`SELECT count(*)::int AS n FROM events WHERE user_id IS NULL AND created_at < ${ORPHAN_EVENTS_CUTOFF.toISOString()}::timestamptz`)) as unknown as Array<{ n: number }>;
    let lines = (await adminLines()).length;
    const median = (xs: number[]) => [...xs].sort((x, y) => x - y)[xs.length >> 1]!;
    const fmt = (xs: number[]) => xs.map((x) => x.toFixed(1)).join(" / ");

    // Another cutoff's marker (a later scope B) is never read: the hourly run reads the scope and records ITS OWN marker.
    const otherKey = orphanScrubDrainedKey(new Date("2027-01-01T00:00:00Z"));
    await db.execute(sql`INSERT INTO app_settings (key, value) VALUES (${otherKey}, '2027-01-02T00:00:00.000Z')`);
    const first = spy();
    const f = A(await runOrphanEventsScrub("on", { ops: first.ops }));
    assert.deepEqual([first.log.markerReads, first.log.selects.length, first.log.updates.length, first.log.counts, f.marker.action], [1, 1, 0, 0, "recorded"], "another cutoff's marker ignored: one full read, no UPDATE, no count, own marker recorded");
    assert.equal(await markerValue(), f.marker.at);
    await db.execute(sql`DELETE FROM app_settings WHERE key = ${otherKey}`);
    await newLine(lines++);

    // The HOURLY no-op = the marker path: ONE app_settings key read, nothing else read, no write. Measured.
    const hourlyMs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const k = spy();
      const t0 = performance.now();
      const r = A(await runOrphanEventsScrub("on", { ops: k.ops }));
      hourlyMs.push(performance.now() - t0);
      assert.deepEqual(stable(r), { state: "scrubbed", changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 0, stoppedBy: null });
      assert.deepEqual([k.log.markerReads, k.log.selects.length, k.log.updates.length, k.log.counts], [1, 0, 0, 0], "hourly no-op: 1 marker read, 0 events reads, 0 UPDATE, 0 count");
      assert.deepEqual([r.marker.action, r.marker.at], ["drained", f.marker.at]);
      const line = await newLine(lines++);
      assert.equal(aLine(line.message), `Orphan events scrub (write): drained (marker ${f.marker.at}), nothing read${NO_ACC}`);
      assert.equal(line.level, "info");
    }

    // The DAILY re-verify (04 UTC write run) on the drained scope: the marker ignored, the FULL read. Measured.
    const verifyMs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const k = spy();
      const t0 = performance.now();
      const r = A(await runOrphanEventsScrub("on", { ops: k.ops, verify: true }));
      verifyMs.push(performance.now() - t0);
      assert.deepEqual([k.log.markerReads, k.log.selects.length, k.log.updates.length, k.log.counts], [0, 1, 0, 0], "re-verify: marker not read, ONE full read, 0 UPDATE, 0 count");
      assert.deepEqual([r.verify, r.marker.action, r.changed], [true, "recorded", 0]);
      assert.match(aLine((await newLine(lines++)).message), /^Orphan events scrub \(write, daily re-verify\): 0 rows changed in \d+ ms over 1 pass \(remaining: 0\); scope drained: marker recorded /);
    }
    assert.equal(await statements(), 0, "no-op and re-verify on a drained scope: NO UPDATE statement reached Postgres");
    for (const q of [`DROP TRIGGER test_count_update ON events`, `DROP FUNCTION test_count_update()`, `DROP TABLE test_update_statements`]) await db.execute(sql.raw(q));
    ok(
      `drained scope: hourly no-op = 1 app_settings key read, 0 events read, 0 UPDATE: MEASURED ${fmt(hourlyMs)} ms (median ${median(hourlyMs).toFixed(1)} ms); ` +
        `daily 04 re-verify over ${inScopeRows} in-scope rows (all scrubbed) = 1 full read, 0 UPDATE: MEASURED ${fmt(verifyMs)} ms (median ${median(verifyMs).toFixed(1)} ms); both incl. the admin line's INSERT`,
    );
  }

  // ── the re-verify finds candidates (the marker set): it CLEARS the marker and scrubs them ──
  {
    const AT = await markerValue();
    assert.ok(AT, "the marker is set");
    await seed(4, true);
    let lines = (await adminLines()).length;
    // The hourly run trusts the marker (reads nothing): the rows wait for the daily re-verify.
    assert.equal(A(await runOrphanEventsScrub("on")).marker.action, "drained");
    await newLine(lines++);
    assert.equal((await candidateIds()).length, 4, "presence: the 4 candidates are still there");
    const v = A(await runOrphanEventsScrub("on", { verify: true }));
    assert.deepEqual([v.changed, v.remaining, v.marker.action, v.marker.at], [4, 0, "cleared", AT], "re-verify: marker cleared, the 4 scrubbed");
    assert.equal(await markerValue(), null, "the marker row is gone");
    const line = await newLine(lines++);
    assert.equal(aLine(line.message), `Orphan events scrub (write, daily re-verify): 4 rows changed in ${v.elapsedMs} ms over 1 pass (remaining: 0); the daily re-verify found candidates: drained marker (${AT}) cleared${NO_ACC}`);
    // The next hourly run reads the scope again (no marker), finds it empty, records a new marker.
    const n = A(await runOrphanEventsScrub("on"));
    assert.deepEqual([n.passes, n.changed, n.marker.action], [1, 0, "recorded"]);
    ok("re-verify: with the marker set and candidates present, the hourly run trusts the marker, the 04 run clears it and scrubs them; the next hourly run re-records it");
  }

  // ── (#818) tenant events written without an account, last 24 h ──────────
  {
    const now = Date.now();
    // These report rows (user_id NULL) must fall AFTER the cutoff, or they would be orphan-scrub candidates.
    assert.ok(now - 25 * 3600e3 > ORPHAN_EVENTS_CUTOFF.getTime(), "the window's rows are after the cutoff");
    const report = (name: string, at: number) =>
      db.execute(sql`INSERT INTO events (user_id, level, source, event, message, metadata, created_at)
        VALUES (NULL, 'error', 'web', 'tenant_event_without_account', ${`Tenant event written with no account: ${name}`}, ${JSON.stringify({ originalEvent: name })}::jsonb, ${new Date(at).toISOString()}::timestamptz)`);
    await report("client_added", now - 3600e3);
    await report("book_success", now - 2 * 3600e3);
    await report("client_added", now - 25 * 3600e3); // older than 24 h: not counted
    const a = await countAccountlessTenantEvents(Date.now());
    assert.ok(a);
    assert.equal(a.total, 2);
    assert.deepEqual([...a.byName].sort((x, y) => String(x.name).localeCompare(String(y.name))), [{ name: "book_success", n: 1 }, { name: "client_added", n: 1 }]);
    const PART = "tenant events written without an account (last 24 h): 2 [book_success × 1, client_added × 1]";
    assert.equal(accountlessTenantEventsPart(a), PART, "exactly the two in the window, with their counts");
    // On the 04 count line and on the write run's admin line.
    const c = await runOrphanEventsScrub("count");
    assert.ok(orphanEventsSummary(c).endsWith(`; ${PART}`), orphanEventsSummary(c));
    let lines = (await adminLines()).length;
    await runOrphanEventsScrub("on");
    assert.ok((await newLine(lines++)).message.endsWith(`; ${PART}`), "the write run's admin line carries it");
    // The plan: the (user_id, event, created_at) index.
    await db.execute(sql`ANALYZE events`);
    const plan = ((await db.execute(sql`EXPLAIN ${accountlessTenantEventsQuery(new Date(Date.now() - 24 * 3600e3))}`)) as unknown as Array<Record<string, string>>).map((r) => Object.values(r)[0]).join("\n");
    assert.ok(plan.includes("events_user_event_created_idx"), `the count uses events_user_event_created_idx:\n${plan}`);
    // None → 0.
    await db.execute(sql`DELETE FROM events WHERE event = 'tenant_event_without_account'`);
    assert.equal(accountlessTenantEventsPart(await countAccountlessTenantEvents(Date.now())), "tenant events written without an account (last 24 h): 0");
    ok(`accountless (#818): « ${PART} » (the 25-h-old row left out), on the count line and the admin line; plan uses events_user_event_created_idx; none → 0`);
  }

  // ── SCOPE B (user-less tenant / unclassified, CUTOFF <= created < CUTOFF2) and T (tenant_deleted of the old shape) ──
  {
    assert.equal(ORPHAN_EVENTS_CUTOFF2.toISOString(), "2026-12-17T05:20:00.000Z");
    const KEY_B = orphanScopeDrainedKey("B");
    const KEY_T = orphanScopeDrainedKey("T");
    // Test-only (as reopen() for A): B / T drained in the sections above; rows are planted in them now.
    await db.execute(sql`DELETE FROM app_settings WHERE key IN (${KEY_B}, ${KEY_T})`);
    const ADMIN_ID = "00000000-0000-4000-8000-0000000000ad";
    const GONE = "00000000-0000-4000-8000-0000000000d1";
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${ADMIN_ID}, 'admin@orphan.example.test', 'x', 'admin')`);
    const IN_B = "2026-12-16T10:00:00Z";
    const B_LAST = "2026-12-17T05:19:59Z";
    const AT_C2 = "2026-12-17T05:20:00Z";
    const AFTER_C2 = "2026-12-17T05:20:01Z";
    const TD_OLD_MSG = `Admin ${ADMIN_ID} a supprimé le tenant ${GONE} · Twilio: 1 libérés, 0 échecs`;
    const TD_OLD_META = { deletedUserId: GONE, emailHash: "0123456789ab", twilioReleased: 1, twilioFailed: 0, twilioErrors: [{ sid: "PN0001", error: "planted error text" }] };
    const TD_SPEC = { deletedUserId: GONE, twilioReleased: 1, twilioFailed: 0 };
    type SeedBT = { key: string; userId: string | null; at: string; event: string; message: string; metadata: unknown; scope: "B" | "T" | null; to?: { message: string; metadata: unknown }; unclassified?: boolean };
    const SEEDS_BT: SeedBT[] = [
      { key: "bTenant", userId: null, at: IN_B, event: "client_added", message: TENANT_MSG, metadata: { callId: "c-b1", name: "planted-name-8812", fromNumber: "+15550001234", costUsd: 0.25 }, scope: "B", to: { message: "", metadata: { callId: "c-b1", costUsd: 0.25 } } },
      { key: "bLastSecond", userId: null, at: B_LAST, event: "book_success", message: "Booked planted-name-8812", metadata: { callId: "c-b2" }, scope: "B", to: { message: "", metadata: { callId: "c-b2" } } },
      { key: "bUnknown", userId: null, at: IN_B, event: "some_future_event", message: "free text planted-name-8812", metadata: { n: 1 }, scope: "B", to: { message: "", metadata: { n: 1 } }, unclassified: true },
      { key: "bWrapper", userId: null, at: IN_B, event: "worker_event_unclassified", message: "Worker said: planted-name-8812", metadata: { originalEvent: "x_ev", callerName: "planted-name-8812", n: 1 }, scope: "B", to: { message: "", metadata: { n: 1 } }, unclassified: true },
      { key: "bAudit", userId: null, at: IN_B, event: "subscription_paid", message: "Paid by planted@example.test", metadata: { orderId: "o-b1", amount: 89, email: "planted@example.test" }, scope: "B", to: { message: "subscription_paid", metadata: { orderId: "o-b1", amount: 89 } } },
      { key: "bTdUserless", userId: null, at: IN_B, event: "tenant_deleted", message: TD_OLD_MSG, metadata: TD_OLD_META, scope: "B", to: { message: "tenant_deleted", metadata: TD_SPEC } },
      // In no scope, or in scope with nothing to change: byte-identical in both modes.
      { key: "bAdmin", userId: null, at: IN_B, event: "agent_config_loaded", message: ADMIN_MSG, metadata: { callId: "c-b3", calledNumber: 15550009999, latencyMs: 120 }, scope: null },
      { key: "bAdminPrefix", userId: null, at: IN_B, event: "realtime_provider_future", message: "provider diagnostic planted-name-8812", metadata: { name: "planted-name-8812" }, scope: null },
      { key: "bAuditCurrent", userId: null, at: IN_B, event: "subscription_paid", message: "subscription_paid", metadata: { orderId: "o-b2", amount: 89 }, scope: null },
      { key: "atC2", userId: null, at: AT_C2, event: "client_added", message: TENANT_MSG, metadata: { name: "planted-name-8812" }, scope: null },
      { key: "afterC2", userId: null, at: AFTER_C2, event: "client_added", message: TENANT_MSG, metadata: { name: "planted-name-8812" }, scope: null },
      { key: "bLinked", userId: LIVE, at: IN_B, event: "client_added", message: TENANT_MSG, metadata: { name: "planted-name-8812" }, scope: null },
      // T: tenant_deleted by SHAPE, whatever its date / account.
      { key: "tOld", userId: ADMIN_ID, at: "2026-12-10T09:00:00Z", event: "tenant_deleted", message: TD_OLD_MSG, metadata: TD_OLD_META, scope: "T", to: { message: "tenant_deleted", metadata: TD_SPEC } },
      { key: "tOldUserlessAfter", userId: null, at: AFTER_C2, event: "tenant_deleted", message: TD_OLD_MSG, metadata: TD_OLD_META, scope: "T", to: { message: "tenant_deleted", metadata: TD_SPEC } },
      { key: "tCurrent", userId: ADMIN_ID, at: "2026-12-17T09:00:00Z", event: "tenant_deleted", message: "tenant_deleted", metadata: TD_SPEC, scope: null },
      { key: "tSubSetOld", userId: ADMIN_ID, at: "2026-12-10T09:00:00Z", event: "admin_subscription_set", message: `Admin ${ADMIN_ID} → ${GONE} : time_zone=Asia/Jerusalem`, metadata: { targetUserId: GONE, changed: ["time_zone=Asia/Jerusalem"] }, scope: null },
    ];
    const bt: Record<string, string> = {};
    for (const x of SEEDS_BT) {
      const [row] = (await db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
        VALUES (${x.userId}, 'web', ${x.event}, ${x.message}, ${JSON.stringify(x.metadata)}::jsonb, ${x.at}::timestamptz) RETURNING id::text AS id`)) as unknown as Array<{ id: string }>;
      bt[x.key] = row!.id;
    }
    const keyOf = (id: string) => SEEDS_BT.find((x) => bt[x.key] === id)?.key ?? id;
    const btRow = (rows: Snap[], key: string) => rows.find((r) => r.id === bt[key])!;
    const before = await snapshot();
    for (const k of ["bTenant", "bWrapper", "atC2", "afterC2", "bLinked", "bAdminPrefix"]) assert.ok((btRow(before, k).message + btRow(before, k).m).includes("planted-name-8812"), `sensor: the planted name IS in ${k}`);
    for (const k of ["tOld", "tOldUserlessAfter", "bTdUserless"]) assert.ok(btRow(before, k).m.includes("0123456789ab") && btRow(before, k).m.includes("planted error text"), `sensor: ${k}'s e-mail hash + error text ARE there`);

    // The SQL (scope + candidate filter) ≡ the decision, per scope; no other candidate in the table.
    for (const s of ["B", "T"] as const) {
      const inS = await db.select({ id: events.id, userId: events.userId, createdAt: events.createdAt, eventName: events.event, message: events.message, metadata: events.metadata }).from(events).where(orphanScopeSql(s));
      const js = inS.filter((r) => decideOrphanEventScrub(r, s) !== null).map((r) => keyOf(r.id)).sort();
      const q = (await db.select({ id: events.id }).from(events).where(and(orphanScopeSql(s), orphanCandidateSql()))).map((r) => keyOf(r.id)).sort();
      const expected = SEEDS_BT.filter((x) => x.scope === s).map((x) => x.key).sort();
      assert.deepEqual(js, expected, `${s}: the decision changes exactly the expected rows`);
      assert.deepEqual(q, expected, `${s}: the SQL selects exactly the rows the decision changes`);
    }
    // The scopes are disjoint: no row in two of them.
    const [{ n: overlap }] = (await db.execute(sql`SELECT count(*)::int AS n FROM events WHERE ((${orphanScopeSql("A")})::int + (${orphanScopeSql("B")})::int + (${orphanScopeSql("T")})::int) > 1`)) as unknown as Array<{ n: number }>;
    assert.equal(overlap, 0, "no row in two scopes");
    const nB = SEEDS_BT.filter((x) => x.scope === "B").length;
    const nT = SEEDS_BT.filter((x) => x.scope === "T").length;
    assert.deepEqual([nB, nT], [6, 2], "the seed: 6 B candidates, 2 T candidates");
    ok(`scope B / T: SQL ≡ decision (${nB} B, ${nT} T candidates; admin / prefix / current audit / at + after CUTOFF2 / linked / current tenant_deleted / admin_subscription_set out); disjoint`);

    // COUNT-ONLY: each scope counted; the whole table byte-identical.
    const c = await runOrphanEventsScrub("count");
    assert.ok(c.state === "counted");
    assert.deepEqual([c.total, c.totalB, c.totalT], [0, nB, nT], "count-only: A 0 (drained), B 6, T 2");
    // VP 17/12: the 04 line prints T's scan time (a non-negative integer of ms).
    assert.ok(c.scanTMs !== null && c.scanTMs !== undefined && Number.isInteger(c.scanTMs) && c.scanTMs >= 0, `T's scan time: ${c.scanTMs}`);
    assert.match(orphanEventsSummary(c), new RegExp(`; ${LB.replace(/[()]/g, "\\$&")}: ${nB} in scope; tenant_deleted \\(old shape\\): ${nT} in scope \\(scan \\d+ ms\\); `), orphanEventsSummary(c));
    assert.ok(orphanEventsSummary(c).includes(`(scan ${c.scanTMs} ms)`));
    assert.deepEqual(await snapshot(), before, "count-only: the WHOLE events table byte-identical");
    ok(`count-only: « ${orphanEventsSummary(c)} », the table byte-identical`);

    // WRITE: exactly the B and T candidates, to the expected values; everything else byte-identical.
    let lines = (await adminLines()).length;
    const w = (await runOrphanEventsScrub("on")) as OrphanEventsWriteRun;
    assert.equal(w.state, "scrubbed");
    assert.deepEqual([w.scopes.A.marker.action, w.scopes.B.changed, w.scopes.B.unclassified, [...w.scopes.B.unclassifiedNames].sort(), w.scopes.B.remaining, w.scopes.T.changed, w.scopes.T.remaining], ["drained", nB, 2, ["some_future_event", "worker_event_unclassified"], 0, nT, 0]);
    const after = await snapshot();
    for (const x of SEEDS_BT) {
      const a = btRow(after, x.key);
      const b = btRow(before, x.key);
      if (x.to) assert.deepEqual([a.message, JSON.parse(a.m)], [x.to.message, x.to.metadata], `${x.key}: scrubbed to the expected values`);
      else assert.deepEqual(a, b, `${x.key}: byte-identical`);
      assert.deepEqual([a.user_id, a.level, a.source, a.event, a.created_at], [b.user_id, b.level, b.source, b.event, b.created_at], `${x.key}: other columns untouched`);
    }
    assert.equal(btRow(after, "bLastSecond").m, btRow(before, "bLastSecond").m, "clean metadata: its bytes kept (message only)");
    const wl = await newLine(lines++);
    const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const scopePart = (label: string, n: number) => `${esc(label)}: ${n} rows changed in \\d+ ms over 1 pass \\(remaining: 0\\)`;
    assert.match(wl.message, new RegExp(` \\| ${scopePart(LB, nB)} \\| ${scopePart(LT, nT)}${esc(NO_ACC)}$`), wl.message);
    const wm = JSON.parse(wl.m) as { changed: number; scopes: Record<string, { changed: number; remaining: number | null }> };
    assert.deepEqual([wm.changed, wm.scopes.B!.changed, wm.scopes.T!.changed, wm.scopes.B!.remaining, wm.scopes.T!.remaining], [nB + nT, nB, nT, 0, 0], "the admin line's metadata: each scope's counts");
    assert.equal(orphanEventsSummary(w), `orphan events scrubbed: ${LA}: 0 (of which unclassified: 0; remaining: 0); ${LB}: ${nB} (of which unclassified: 2 [some_future_event, worker_event_unclassified]; remaining: 0); ${LT}: ${nT} (of which unclassified: 0; remaining: 0)`);
    ok(`write: B ${nB} + T ${nT} rows to their expected values; admin B-window, prefix, current audit, at / after CUTOFF2, linked, current tenant_deleted, admin_subscription_set byte-identical; the line: « ${wl.message} »`);

    // A second write run: B / T first passes empty → each records its OWN marker; nothing rewritten.
    const w2 = (await runOrphanEventsScrub("on")) as OrphanEventsWriteRun;
    assert.deepEqual([w2.changed, w2.scopes.B.marker.action, w2.scopes.T.marker.action], [0, "recorded", "recorded"]);
    assert.deepEqual(await snapshot(), after, "a second write run rewrites nothing");
    const markerOf = async (k: string) => ((await db.execute(sql`SELECT value FROM app_settings WHERE key = ${k}`)) as unknown as Array<{ value: string }>)[0]?.value ?? null;
    assert.deepEqual([await markerOf(KEY_B), await markerOf(KEY_T)], [w2.scopes.B.marker.at, w2.scopes.T.marker.at], "B's and T's markers under their own keys");
    assert.notEqual(KEY_B, MARKER_KEY);
    await newLine(lines++);
    // A third: every scope drained → three key reads, the line says so; nothing rewritten.
    const w3 = (await runOrphanEventsScrub("on")) as OrphanEventsWriteRun;
    const l3 = await newLine(lines++);
    assert.equal(
      l3.message,
      `Orphan events scrub (write): ${LA}: drained (marker ${w3.scopes.A.marker.at}), nothing read | ${LB}: drained (marker ${w2.scopes.B.marker.at}), nothing read | ${LT}: drained (marker ${w2.scopes.T.marker.at}), nothing read${NO_ACC}`,
    );
    assert.deepEqual(await snapshot(), after, "the drained no-op rewrites nothing");
    const c2 = await runOrphanEventsScrub("count");
    assert.ok(c2.state === "counted" && c2.totalB === 0 && c2.totalT === 0, "count-only after: B 0, T 0");
    // The daily RE-VERIFY's line prints T's scan time; scanMs in its metadata.
    const rv = (await runOrphanEventsScrub("on", { verify: true })) as OrphanEventsWriteRun;
    const lrv = await newLine(lines++);
    assert.ok(Number.isInteger(rv.scopes.T.scanMs) && rv.scopes.T.scanMs! >= 0);
    assert.match(lrv.message, / \| tenant_deleted \(old shape\): 0 rows changed in \d+ ms over 1 pass \(remaining: 0\) \(scan \d+ ms\); scope drained: marker recorded /, lrv.message);
    assert.equal((JSON.parse(lrv.m) as { scopes: { T: { scanMs: number } } }).scopes.T.scanMs, rv.scopes.T.scanMs, "scanMs in the metadata");
    ok(`idempotent: the 2nd write run records B's and T's own markers (rewrites nothing), the 3rd is drained on all three scopes; count-only then: B 0, T 0; T's scan: 04 count ${c.scanTMs} ms, re-verify ${rv.scopes.T.scanMs} ms`);

    // COST evidence (printed, not asserted): the B and T count plans.
    await db.execute(sql`ANALYZE events`);
    const plan = async (s: "B" | "T") =>
      ((await db.execute(sql`EXPLAIN SELECT count(*) FROM events WHERE ${and(orphanScopeSql(s), orphanCandidateSql())}`)) as unknown as Array<Record<string, string>>).map((r) => Object.values(r)[0]).join("\n");
    console.log(`  plan B:\n${await plan("B")}\n  plan T:\n${await plan("T")}`);
    ok("plans printed for the B and T counts");
  }

  assert.equal(networkAttempts, 0, "no network attempt");
  console.log(`orphan-events-scrub-db: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
