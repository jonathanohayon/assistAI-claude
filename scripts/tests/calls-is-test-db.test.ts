// calls.is_test (migration 0076, lib/calls/is-test.ts) against a THROWAWAY
// Postgres, through the real code:
//   1. POST /api/calls/end with `isTest: true`: ONE marked row (is_test,
//      duration, engine; EMPTY transcript and summary), the response says
//      test, ONE test_session_recorded event and nothing else: no
//      call_received, no forwarding check (an open forwarding test stays
//      undetected), no summary / recap / Sheets (every network call throws);
//   2. an absent / false / non-boolean flag = the real path, byte-identical:
//      same SQL statements and params (ids and instants normalised), same
//      stored row (id / created_at aside), same response (callId aside), same
//      events; is_test false;
//   3. EVERY reader of calls, over ONE real call + ONE test call of the same
//      account, in three states: A (the test row as written), B (its is_test
//      flipped to false = a real call), C (the test row deleted):
//        excluding readers (calls): A == C and A != B;
//        including readers (minutes / cost): A == B and A != C;
//      plus the explicit numbers (counts 1, seconds both);
//   1b. calls/end only through the internal secret: a tenant session, no
//      secret, a wrong secret (with and without isTest) → 401, no calls row,
//      exactly one calls_end_forbidden warning per refusal (no user id,
//      nothing from the body), no other event;
//   4. the trial gate (call path): its SQL never mentions is_test and is the
//      same single statement as before;
//   5. end to end: a normal call + two test sessions on connector C through
//      the real calls/end (internal secret, isTest: true) → absent from the
//      vox "Appels" list and its total, the detail, /api/v1/transcripts and
//      C's card (« Dernier appel », reachability); present in the vox
//      billing usage and the trial gate's seconds.
// Plain `npm test` skips it. Run it with:  bash scripts/calls-is-test-db.sh
// Only a 127.0.0.1/localhost URL is accepted; mock data only (+1555, example.com).

import assert from "node:assert/strict";

const url = process.env.CALLS_IS_TEST_DB_URL;
if (!url) {
  console.log("SKIPPED calls-is-test-db (set CALLS_IS_TEST_DB_URL — see scripts/calls-is-test-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __callsIsTestHooks?: boolean }).__callsIsTestHooks) throw new Error("run with --import the calls-is-test hooks");
process.env.DATABASE_URL = url;
Object.assign(process.env, { INTERNAL_SECRET: "test-internal-secret" });
delete process.env.OPENAI_API_KEY;
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: unexpected network call to ${u}`);
}) as typeof fetch;

const ACC = "00000000-0000-4000-8000-0000000e7001";
const END = "00000000-0000-4000-8000-0000000e7002"; // the calls/end account
const LINE = "+15550000801";
const END_LINE = "+15550000802";
const CALLER = "+15550000899";
const KON = "50000000-0000-4000-8000-0000000e70c1";
const REAL_ID = "60000000-0000-4000-8000-0000000e7a01";
const TEST_ID = "60000000-0000-4000-8000-0000000e7a02";
const REAL_SECONDS = 600; // 10 min
const TEST_SECONDS = 1200; // 20 min

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const endRoute = await import("../../app/api/calls/end/route");
  const billing = await import("../../app/api/dashboard/billing-stats/route");
  const latestCall = await import("../../app/api/debug/latest-call/route");
  const { listCalls, getCallDetail } = await import("../../lib/calls/query");
  const { computeDashboardStats } = await import("../../lib/dashboard-stats");
  const { loadConnectorCalls } = await import("../../lib/connectors/page");
  const { statsFor } = await import("../../lib/owner-digest-run");
  const { queryTranscripts } = await import("../../lib/transcripts");
  const { digestCallFigures } = await import("../../lib/monitoring");
  const { signupTrialSecondsQuery, signupTrialSecondsUsed } = await import("../../lib/agent/session-config/trial-gate");
  const { computeFinanceStatsBase } = await import("../../lib/finance/cost");
  const { getCostRates } = await import("../../lib/finance/rates-storage");
  const { pendingOverageFor } = await import("../../lib/order-create");
  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const rows = <T>(r: unknown) => (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];
  const g = globalThis as { __campgateSession?: { user: { id: string } } | null };

  // The query log: the SQL text + params of every statement lib/db builds.
  const log: string[] = [];
  let logging = false;
  {
    const d = (db as unknown as { dialect: { sqlToQuery: (q: unknown) => { sql: string; params: unknown[] } } }).dialect;
    const original = d.sqlToQuery.bind(d);
    d.sqlToQuery = (q: unknown) => {
      const built = original(q);
      if (logging) log.push(`${built.sql} -- params ${JSON.stringify(built.params)}`);
      return built;
    };
  }

  const NOW = Date.now();
  // The two "recent" calls: minutes before NOW, but never before the local
  // start of today (dashboard-stats counts from local midnight / the 1st),
  // so the suite holds at any fixed instant (--at), even just after midnight.
  const startOfToday = new Date(NOW);
  startOfToday.setHours(0, 0, 0, 0);
  const at = (minAgo: number) => new Date(Math.max(NOW - minAgo * 60_000, startOfToday.getTime() + (minAgo === 10 ? 1_000 : 2_000))).toISOString();
  const paidUntil = new Date(NOW + 10 * 86_400_000).toISOString();

  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`); // cascades
  await exec(sql`INSERT INTO users (id, email, password_hash, display_name, subscription_plan, subscription_status, subscription_period, paid_until, role, locale, products)
    VALUES (${ACC}, 'acc@is-test.example.com', 'x', 'Is Test Mock', 'premium', 'active', 'monthly', ${paidUntil}, 'user', 'en', '{"base":"reception","addons":[]}'::jsonb),
           (${END}, 'end@is-test.example.com', 'x', 'End Mock', 'premium', 'active', 'monthly', ${paidUntil}, 'user', 'en', NULL)`);
  for (const [uid, line] of [[ACC, LINE], [END, END_LINE]]) {
    await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en')`);
    await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${line})`);
  }

  // ── 1. calls/end with isTest: true ────────────────────────────────────
  const post = async (body: Record<string, unknown>) => {
    const res = await endRoute.POST(
      new NextRequest("http://localhost/api/calls/end", {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-secret": "test-internal-secret" },
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const baseBody = {
    fromNumber: CALLER,
    toNumber: END_LINE,
    transcript: [],
    durationSeconds: 42,
    realtimeProvider: "openai",
    realtimeModel: "gpt-realtime-mock",
    callId: "call-_+15550000899_mock1",
  };
  // An open forwarding test: a real phone call would mark it detected.
  await exec(sql`UPDATE agent_configs SET forwarding_test_started_at = now() WHERE user_id = ${END}`);
  const t = await post({ ...baseBody, transcript: [{ role: "user", text: "testing" }, { role: "assistant", text: "hello" }], isTest: true });
  assert.equal(t.status, 200);
  assert.equal(t.json.ok, true);
  assert.equal(t.json.test, true);
  assert.deepEqual(Object.keys(t.json).sort(), ["callId", "ok", "test"]);
  const [testRow] = rows<Record<string, unknown>>(await exec(sql`SELECT * FROM calls WHERE id = ${String(t.json.callId)}::uuid`));
  assert.equal(testRow.is_test, true);
  assert.equal(testRow.user_id, END);
  assert.equal(testRow.duration_seconds, 42);
  assert.equal(testRow.realtime_provider, "openai");
  assert.equal(testRow.realtime_model, "gpt-realtime-mock");
  assert.deepEqual(testRow.transcript, [], "no transcript is ever written for a test");
  assert.equal(testRow.summary, "");
  assert.equal(testRow.call_type, "");
  assert.equal(testRow.whatsapp_client_sid, null);
  assert.equal(testRow.whatsapp_owner_sid, null);
  assert.equal(testRow.whatsapp_error, null);
  const testEvents = rows<{ event: string; metadata: Record<string, unknown> }>(await exec(sql`SELECT event, metadata FROM events WHERE user_id = ${END}`));
  assert.deepEqual(testEvents.map((e) => e.event), ["test_session_recorded"], "one event, no call_received / recap / summary");
  assert.deepEqual(testEvents[0].metadata, { callId: t.json.callId, durationSeconds: 42 });
  const [fwd] = rows<{ d: unknown }>(await exec(sql`SELECT forwarding_detected_at AS d FROM agent_configs WHERE user_id = ${END}`));
  assert.equal(fwd.d, null, "a test never runs the forwarding check");
  console.log("ok: calls/end isTest → one marked row (empty transcript/summary), one test event, no forwarding check, no network");

  // ── 1b. isTest only through the internal secret ──────────────────────
  // calls/end is gated by requireInternalSecret (x-internal-secret header):
  // a tenant session, no secret or a wrong secret → 401, no calls row, no
  // event of any account. The only write is the PRE-EXISTING
  // calls_end_forbidden warn event (no user id, nothing from the body).
  await exec(sql`DELETE FROM calls`);
  await exec(sql`DELETE FROM events`);
  const refusedPost = async (headers: Record<string, string>, body: Record<string, unknown>) =>
    endRoute.POST(
      new NextRequest("http://localhost/api/calls/end", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    );
  let refusals = 0;
  for (const [label, session, headers] of [
    ["tenant session, no secret", { user: { id: END } }, {}],
    ["no session, no secret", null, {}],
    ["wrong secret", null, { "x-internal-secret": "wrong-secret" }],
    ["tenant session + wrong secret", { user: { id: END } }, { "x-internal-secret": "test-internal-secret-x" }],
  ] as const) {
    for (const flag of [{ isTest: true }, {}]) {
      g.__campgateSession = session;
      const res = await refusedPost(headers, { ...baseBody, userId: END, ...flag });
      refusals++;
      assert.equal(res.status, 401, `${label} ${JSON.stringify(flag)}: refused`);
      assert.deepEqual(await res.json(), { error: "unauthorized" });
      const [n] = rows<{ n: number }>(await exec(sql`SELECT count(*)::int AS n FROM calls`));
      assert.equal(n.n, 0, `${label} ${JSON.stringify(flag)}: no calls row`);
      const evs = rows<{ event: string; user_id: string | null; metadata: unknown }>(await exec(sql`SELECT event, user_id, metadata FROM events`));
      assert.deepEqual(
        evs.map((e) => [e.event, e.user_id, e.metadata]),
        Array.from({ length: refusals }, () => ["calls_end_forbidden", null, {}]),
        `${label} ${JSON.stringify(flag)}: no event but the pre-existing forbidden warning (no user, no body data): ${JSON.stringify(evs)}`,
      );
    }
  }
  g.__campgateSession = null;
  await exec(sql`DELETE FROM events`);
  console.log(`ok: calls/end refuses a tenant session / no secret / a wrong secret (${refusals} posts, with and without isTest): 401, no row, no account event`);

  // ── 2. absent / false / non-boolean = the real path, byte-identical ───
  await exec(sql`DELETE FROM calls WHERE user_id = ${END}`);
  await exec(sql`DELETE FROM events WHERE user_id = ${END}`);
  await exec(sql`UPDATE agent_configs SET forwarding_test_started_at = NULL WHERE user_id = ${END}`);
  const norm = (s: string) =>
    s
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<uuid>")
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<ts>")
      .replace(/"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?\+00"/g, "<ts>");
  const realRun = async (flag: Record<string, unknown>) => {
    log.length = 0;
    logging = true;
    const r = await post({ ...baseBody, ...flag });
    logging = false;
    const statements = log.map(norm);
    const [row] = rows<Record<string, unknown>>(await exec(sql`SELECT * FROM calls WHERE id = ${String(r.json.callId)}::uuid`));
    const evs = rows<{ event: string }>(await exec(sql`SELECT source, event, level, message FROM events WHERE user_id = ${END} ORDER BY created_at, id`));
    await exec(sql`DELETE FROM calls WHERE user_id = ${END}`);
    await exec(sql`DELETE FROM events WHERE user_id = ${END}`);
    const { id: _id, created_at: _c, ...stored } = row;
    void _id;
    void _c;
    const { callId: _k, ...response } = r.json;
    void _k;
    return { status: r.status, response, stored, statements, evs };
  };
  const absent = await realRun({});
  assert.equal(absent.status, 200);
  assert.equal(absent.stored.is_test, false);
  assert.equal(absent.response.skipped, "empty transcript", "the real path ran");
  assert.ok(absent.evs.some((e) => e.event === "call_received"));
  assert.ok(absent.statements.length > 2);
  for (const flag of [{ isTest: false }, { isTest: "true" }, { isTest: 1 }, { isTest: null }]) {
    const other = await realRun(flag);
    assert.deepEqual(other, absent, `isTest=${JSON.stringify(flag.isTest)} = the absent flag, byte for byte`);
  }
  console.log(`ok: absent / false / non-boolean isTest → identical real path (${absent.statements.length} statements, row, response, events)`);

  // ── 3. Every reader of calls: A (test) / B (flipped) / C (deleted) ────
  await exec(sql`INSERT INTO connectors (id, user_id, name, mode) VALUES (${KON}, ${ACC}, 'Agent one', 'voice')`);
  await exec(sql`INSERT INTO calls (id, user_id, from_number, to_number, transcript, summary, duration_seconds, call_id, connector_id, client_agent_reached, created_at)
    VALUES (${REAL_ID}, ${ACC}, ${CALLER}, ${LINE}, '[{"role":"user","text":"hello"}]'::jsonb, 'Mock summary', ${REAL_SECONDS}, '', ${KON}, true, ${at(10)})`);
  await exec(sql`INSERT INTO calls (id, user_id, from_number, to_number, transcript, summary, duration_seconds, call_id, connector_id, client_agent_reached, is_test, created_at)
    VALUES (${TEST_ID}, ${ACC}, ${CALLER}, ${LINE}, '[]'::jsonb, '', ${TEST_SECONDS}, '', ${KON}, false, true, ${at(5)})`);
  // A finished paid period for pending overage, with one real + one test call.
  const covStart = new Date(NOW - 50 * 86_400_000).toISOString();
  const covEnd = new Date(NOW - 31 * 86_400_000).toISOString();
  await exec(sql`INSERT INTO payment_orders (user_id, plan_key, period, currency, coin, expected_amount, status, expires_at, paid_at, products)
    VALUES (${ACC}, 'essential', 'monthly', 'EUR', '3', 100, 'paid', ${covEnd}, ${covStart},
            ${JSON.stringify([{ kind: "base", product: "reception", period: "monthly", amount: 100, periodStart: covStart, periodEnd: covEnd }])}::jsonb)`);
  const OLD_REAL = "60000000-0000-4000-8000-0000000e7b01";
  const OLD_TEST = "60000000-0000-4000-8000-0000000e7b02";
  // Outside the billing window (paid_until - 1 month), the month and the last day.
  const inCov = new Date(NOW - 35 * 86_400_000).toISOString();
  await exec(sql`INSERT INTO calls (id, user_id, from_number, to_number, duration_seconds, created_at) VALUES (${OLD_REAL}, ${ACC}, ${CALLER}, ${LINE}, 600 * 60, ${inCov})`);
  await exec(sql`INSERT INTO calls (id, user_id, from_number, to_number, duration_seconds, is_test, created_at) VALUES (${OLD_TEST}, ${ACC}, ${CALLER}, ${LINE}, 300 * 60, true, ${inCov})`);

  const period = { since: new Date(NOW - 86_400_000), until: new Date(NOW + 60_000) };
  const billingStats = async () => {
    g.__campgateSession = { user: { id: ACC } };
    const res = await billing.GET(new NextRequest("http://localhost/api/dashboard/billing-stats"));
    assert.equal(res.status, 200);
    return (await res.json()) as {
      usage: { minutesUsed: number };
      outcomes: { inboundTotal: number };
      callsPerDay: { inbound: number }[];
      usageByProduct?: { entries: { entry: string; usedSeconds: number }[] };
    };
  };
  const rates = await getCostRates();
  const readers = {
    // EXCLUDING readers (calls)
    "lib/calls/query.ts listCalls (dashboard + vox list, figures)": async () => {
      const r = await listCalls({ userId: ACC, period, limit: 50, cursor: null });
      return { ids: r.items.map((i) => i.id), figures: r.figures };
    },
    "lib/calls/query.ts getCallDetail (dashboard + vox detail)": async () => ({
      real: (await getCallDetail(ACC, REAL_ID))?.id ?? null,
      test: (await getCallDetail(ACC, TEST_ID))?.id ?? null,
    }),
    "lib/dashboard-stats.ts calls KPIs": async () => {
      const s = await computeDashboardStats(ACC);
      return { callsToday: s.callsToday, avgSeconds: s.avgSeconds, conversion: s.conversion };
    },
    "billing-stats inboundTotal + callsPerDay": async () => {
      const b = await billingStats();
      return { inboundTotal: b.outcomes.inboundTotal, perDay: b.callsPerDay.reduce((n, d) => n + d.inbound, 0) };
    },
    "lib/connectors/page.ts loadConnectorCalls (last call)": async () => {
      const m = await loadConnectorCalls(ACC, [KON]);
      const c = m.get(KON);
      return { last: c?.lastCallAt?.toISOString() ?? null, outcome: c?.lastOutcome ?? null };
    },
    "lib/owner-digest-run.ts statsFor (owner digest)": () => statsFor(ACC, period.since, period.until),
    "lib/transcripts.ts queryTranscripts": async () => {
      const r = await queryTranscripts(ACC, { phone: CALLER, direction: "inbound", subject: null, from: period.since, to: period.until, order: "desc", limit: 50, offset: 0 });
      return { count: r.count, ids: r.items.map((i) => i.id) };
    },
    "lib/monitoring.ts digestCallFigures n (founder digest)": async () => (await digestCallFigures(period.since))?.n,
    "app/api/debug/latest-call": async () => {
      const res = await latestCall.GET(new NextRequest("http://localhost/api/debug/latest-call", { headers: { "x-internal-secret": "test-internal-secret" } }));
      return ((await res.json()) as { call: { id: string } }).call.id;
    },
  } as const;
  const including = {
    "lib/agent/session-config/trial-gate.ts signupTrialSecondsUsed": () => signupTrialSecondsUsed({ id: ACC, trialRestartedAt: null }),
    "lib/products-usage.ts accountUsageByProduct (billing-stats usageByProduct; usage warnings)": async () =>
      (await billingStats()).usageByProduct?.entries.find((e) => e.entry === "reception")?.usedSeconds,
    "billing-stats usage.minutesUsed": async () => (await billingStats()).usage.minutesUsed,
    "lib/dashboard-stats.ts minutesThisMonth": async () => (await computeDashboardStats(ACC)).minutesThisMonth,
    "lib/monitoring.ts digestCallFigures secs (founder digest)": async () => (await digestCallFigures(period.since))?.secs,
    "lib/finance/cost.ts computeFinanceStatsBase inbound minutes": async () => {
      const f = await computeFinanceStatsBase({ rates, from: period.since, to: period.until, granularity: "month", userId: ACC });
      return { inboundMinutes: f.usage.inboundMinutes, total: f.totals.total };
    },
    "lib/order-create.ts pendingOverageFor": () =>
      pendingOverageFor({ userId: ACC, products: { base: "reception", addons: [] }, currency: "EUR", now: new Date(NOW) }),
  } as const;
  const snapshot = async () => {
    const out: Record<string, unknown> = {};
    for (const [k, f] of Object.entries({ ...readers, ...including })) out[k] = JSON.parse(JSON.stringify(await f()));
    return out;
  };

  const A = await snapshot();
  await exec(sql`UPDATE calls SET is_test = false WHERE id IN (${TEST_ID}::uuid, ${OLD_TEST}::uuid)`);
  const B = await snapshot();
  await exec(sql`DELETE FROM calls WHERE id IN (${TEST_ID}::uuid, ${OLD_TEST}::uuid)`);
  const C = await snapshot();
  for (const k of Object.keys(readers)) {
    assert.deepEqual(A[k], C[k], `${k}: a test row is invisible (= no row)`);
    assert.notDeepEqual(A[k], B[k], `${k}: the is_test filter is what hides it`);
    console.log(`ok: excludes tests — ${k}`);
  }
  for (const k of Object.keys(including)) {
    assert.deepEqual(A[k], B[k], `${k}: a test row counts like a real one`);
    assert.notDeepEqual(A[k], C[k], `${k}: the test row is counted`);
    console.log(`ok: counts tests — ${k}`);
  }
  // The explicit numbers in state A.
  const a = A as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual(a["lib/calls/query.ts listCalls (dashboard + vox list, figures)"].ids, [REAL_ID]);
  assert.deepEqual(a["lib/calls/query.ts getCallDetail (dashboard + vox detail)"], { real: REAL_ID, test: null });
  assert.equal(a["lib/dashboard-stats.ts calls KPIs"].callsToday >= 0, true);
  assert.equal(a["lib/dashboard-stats.ts calls KPIs"].avgSeconds, Math.round((REAL_SECONDS + 600 * 60) / 2));
  assert.deepEqual(a["billing-stats inboundTotal + callsPerDay"], { inboundTotal: 1, perDay: 1 });
  assert.equal(a["lib/connectors/page.ts loadConnectorCalls (last call)"].last, at(10));
  assert.deepEqual(a["lib/connectors/page.ts loadConnectorCalls (last call)"].outcome, { at: at(10), ok: true });
  assert.equal(a["lib/owner-digest-run.ts statsFor (owner digest)"].calls, 1);
  assert.equal(a["lib/owner-digest-run.ts statsFor (owner digest)"].minutes, REAL_SECONDS / 60);
  assert.deepEqual(a["lib/transcripts.ts queryTranscripts"], { count: 1, ids: [REAL_ID] });
  assert.equal(a["lib/monitoring.ts digestCallFigures n (founder digest)"], 1);
  assert.equal(a["app/api/debug/latest-call"], REAL_ID);
  assert.equal(a["lib/agent/session-config/trial-gate.ts signupTrialSecondsUsed"], REAL_SECONDS + TEST_SECONDS + 600 * 60 + 300 * 60);
  assert.equal(a["lib/products-usage.ts accountUsageByProduct (billing-stats usageByProduct; usage warnings)"], REAL_SECONDS + TEST_SECONDS);
  assert.equal(a["billing-stats usage.minutesUsed"], (REAL_SECONDS + TEST_SECONDS) / 60);
  assert.equal(a["lib/monitoring.ts digestCallFigures secs (founder digest)"], REAL_SECONDS + TEST_SECONDS);
  assert.equal(a["lib/finance/cost.ts computeFinanceStatsBase inbound minutes"].inboundMinutes, (REAL_SECONDS + TEST_SECONDS) / 60);
  console.log("ok: explicit numbers — calls count 1 / the real call only; minutes and cost count both");

  // ── 4. The trial gate (call path): one statement, no is_test ─────────
  const gateSql = signupTrialSecondsQuery({ id: ACC, trialRestartedAt: null }).toSQL();
  assert.equal(
    gateSql.sql,
    'select coalesce(sum("duration_seconds"), 0)::int from "calls" where "calls"."user_id" = $1',
    "the trial gate's statement is the one from before is_test (minutes count tests)",
  );
  assert.deepEqual(gateSql.params, [ACC]);
  log.length = 0;
  logging = true;
  await signupTrialSecondsUsed({ id: ACC, trialRestartedAt: null });
  logging = false;
  assert.equal(log.length, 1, "the trial gate stays a single query");
  console.log("ok: trial gate — one statement, unchanged text, counts tests");

  // ── 5. End to end: test sessions through the REAL calls/end, then the
  //    REAL readers of the vox account ("Le test n'est pas enregistré et
  //    n'apparaît pas dans vos appels.") ───────────────────────────────
  // One NORMAL call on connector C (agent reached), then TWO test sessions
  // with C's signed route (one reached, one NOT reached). Absent: the vox
  // "Appels" list, its total ("N appels sur la période"), the call detail,
  // /api/v1/transcripts, C's card (« Dernier appel » and its reachability).
  // Present: the vox billing page's usage and the trial gate's seconds.
  await exec(sql`DELETE FROM calls`);
  await exec(sql`DELETE FROM events`);
  Object.assign(process.env, { SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"), SECRETS_KEY_ID: "mock7" });
  const { signConnectorRoute, connectorRouteKey } = await import("../../lib/connectors/route-token");
  const { defaultVoxCallsDeps, listQuery } = await import("../../app/vox-site/[locale]/compte/_calls/source");
  const { defaultVoxBillingDeps } = await import("../../app/vox-site/[locale]/compte/billing-source");
  const { loadConnectorsPage } = await import("../../lib/connectors/page");
  const { generateApiKey } = await import("../../lib/api-keys");
  const transcriptsRoute = await import("../../app/api/v1/transcripts/route");
  const VOX = "00000000-0000-4000-8000-0000000e7003";
  const VOX_LINE = "+15550000803";
  const VOX_CALLER = "+15550000898";
  const KC = "50000000-0000-4000-8000-0000000e70c2";
  await exec(sql`INSERT INTO users (id, email, password_hash, display_name, subscription_plan, subscription_status, subscription_period, paid_until, role, locale, site, products)
    VALUES (${VOX}, 'vox@is-test.example.com', 'x', 'Vox Mock', 'premium', 'active', 'monthly', ${paidUntil}, 'user', 'en', 'vox', '{"base":"reception","addons":[]}'::jsonb)`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language)
    VALUES (${VOX}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en')`);
  await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${VOX}, ${VOX_LINE})`);
  await exec(sql`INSERT INTO connectors (id, user_id, name, mode) VALUES (${KC}, ${VOX}, 'Agent C', 'voice')`);
  const key = connectorRouteKey();
  assert.ok(key, "a route key (mock SECRETS_KEY)");
  const route = signConnectorRoute({ accountId: VOX, connectorId: KC }, key);
  const voxEnd = (extra: Record<string, unknown>) =>
    post({ fromNumber: VOX_CALLER, toNumber: VOX_LINE, transcript: [], realtimeProvider: "openai", realtimeModel: "gpt-realtime-mock", connectorRoute: route, ...extra });

  const normal = await voxEnd({ durationSeconds: 300, callId: "call-_+15550000898_normal", clientAgentReached: true });
  assert.equal(normal.status, 200);
  const NORMAL_ID = String(normal.json.callId);
  const cardOf = async () => {
    const page = await loadConnectorsPage(VOX);
    const card = page?.connectors.find((c) => c.id === KC);
    assert.ok(card, "connector C is on the agents page");
    return JSON.parse(JSON.stringify(card)) as { lastCallAt: string | null } & Record<string, unknown>;
  };
  const cardAfterNormal = await cardOf();
  const [normalRow] = rows<{ created_at: Date; connector_id: string }>(await exec(sql`SELECT created_at, connector_id FROM calls WHERE id = ${NORMAL_ID}::uuid`));
  assert.equal(normalRow.connector_id, KC, "the normal call is attributed to C");
  assert.equal(cardAfterNormal.lastCallAt, new Date(normalRow.created_at).toISOString());

  const testOk = await voxEnd({ durationSeconds: 120, callId: "call-_+15550000898_test1", clientAgentReached: true, isTest: true });
  const testKo = await voxEnd({ durationSeconds: 180, callId: "call-_+15550000898_test2", clientAgentReached: false, isTest: true });
  const TEST_IDS = [String(testOk.json.callId), String(testKo.json.callId)];
  for (const r of [testOk, testKo]) assert.deepEqual([r.status, r.json.test], [200, true]);
  const testRows = rows<{ is_test: boolean; connector_id: string; client_agent_reached: boolean }>(
    await exec(sql`SELECT is_test, connector_id, client_agent_reached FROM calls WHERE id IN (${TEST_IDS[0]}::uuid, ${TEST_IDS[1]}::uuid) ORDER BY duration_seconds`),
  );
  assert.deepEqual([...testRows].map((r) => ({ ...r })), [
    { is_test: true, connector_id: KC, client_agent_reached: true },
    { is_test: true, connector_id: KC, client_agent_reached: false },
  ], "the test rows carry C and the reach outcome");

  // Absent: the vox list and its total, the detail.
  const voxCalls = await defaultVoxCallsDeps({} as Parameters<typeof defaultVoxCallsDeps>[0]);
  const q = listQuery({}, new Date());
  const list = await voxCalls.listCalls({ userId: VOX, period: q.period, cursor: q.cursor });
  assert.deepEqual(list.items.map((i) => i.id), [NORMAL_ID], "vox Appels: the normal call only");
  assert.equal(list.figures.callsReceived, 1, "vox « N appels sur la période » = 1");
  for (const id of TEST_IDS) assert.equal(await voxCalls.getCall(VOX, id), null, "no detail for a test session");
  // Absent: /api/v1/transcripts (the API listing of calls).
  const { key: apiKey } = await generateApiKey(VOX);
  const v1 = await transcriptsRoute.GET(
    new NextRequest(`http://localhost/api/v1/transcripts?phone=${encodeURIComponent(VOX_CALLER)}&direction=all`, { headers: { authorization: `Bearer ${apiKey}` } }),
  );
  assert.equal(v1.status, 200);
  const v1Body = (await v1.json()) as { count: number; items: { id: string }[] };
  assert.deepEqual([v1Body.count, v1Body.items.map((i) => i.id)], [1, [NORMAL_ID]], "API v1 transcripts: the normal call only");
  // Absent: C's card — « Dernier appel » is the normal call's, the failed
  // test does not make C unreachable: the card is exactly the one after the
  // normal call alone.
  assert.deepEqual(await cardOf(), cardAfterNormal, "C's card ignores both test sessions");
  // Present: the vox billing usage and the trial gate's count.
  const voxBilling = await defaultVoxBillingDeps();
  const usage = await voxBilling.loadUsage(VOX);
  assert.ok(usage && usage.kind === "products", "the vox billing usage is read");
  const usedSeconds = (usage.entries as { usedSeconds: number }[]).reduce((n, e) => n + e.usedSeconds, 0);
  assert.equal(usedSeconds, 300 + 120 + 180, "vox billing minutes: the normal call AND both test sessions");
  assert.equal(await voxBilling.trialSecondsUsed(VOX), 300 + 120 + 180, "trial gate (signupTrialSecondsUsedById): both counted");
  assert.equal(await signupTrialSecondsUsed({ id: VOX, trialRestartedAt: null }), 300 + 120 + 180);
  console.log("ok: end to end — 2 test sessions via calls/end: absent from vox Appels (+ total 1), detail, API v1 transcripts, C's card (last call + reachability); present in vox billing minutes and the trial gate");

  await exec(sql`DELETE FROM users`);
  console.log("calls-is-test-db: all passed");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
