// Per-turn response times against a THROWAWAY Postgres, through the REAL
// handlers:
//   1. POST /api/calls/end: turnMetrics → calls.turn_metrics kind "agent";
//      latencyMetrics → kind "latency"; a wrong worker summary → the
//      recomputed one stored + ONE turn_metrics_mismatch event (numbers only);
//      absent / invalid → NULL and the row (every other column) identical to
//      the absent run;
//   2. GET /api/dashboard/calls/[id]: kind agent → responseTimes; kind
//      latency → responseTimes null and NO adminTurnMetrics key for the
//      tenant; an admin (?asUserId) sees adminTurnMetrics for both kinds;
//      an old call (NULL) → null;
//   3. GET /api/dashboard/calls (the list) carries no turn metrics.
// The calls/end bodies have an empty transcript: the handler stores the row
// and returns before any summary / recap. Nothing leaves the process (fetch
// throws). Mock data only (+1555, example.com). Skipped in a plain `npm test`.
// Run with:  bash scripts/turn-metrics-db.sh

import assert from "node:assert/strict";

const url = process.env.TURN_METRICS_DB_URL;
if (!url) {
  console.log("SKIPPED turn-metrics-db (set TURN_METRICS_DB_URL — see scripts/turn-metrics-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __turnMetricsHooks?: boolean }).__turnMetricsHooks) throw new Error("run with --import the turn-metrics hooks");
process.env.DATABASE_URL = url;
Object.assign(process.env, { INTERNAL_SECRET: "test-internal-secret" });
delete process.env.OPENAI_API_KEY;
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: unexpected network call to ${u}`);
}) as typeof fetch;

const ACC = "00000000-0000-4000-8000-0000000d7001";
const ADMIN = "00000000-0000-4000-8000-0000000d70ad";
const LINE = "+15550000701";
const CALLER = "+15550000799";

const agentBody = (): Record<string, unknown> => ({
  v: 1,
  mode: "voice",
  turns: [
    { t_ms: 1200, agent_ms: 800, reply_ms: 1500 },
    { t_ms: 9000, agent_ms: 1200 },
    { t_ms: 15000, agent_ms: 8000, agentTimedOut: true, heldWithFiller: true, first_sound_ms: 600, reply_ms: 900 },
    { t_ms: 21000 },
  ],
  totalTurns: 4,
  measuredAgentTurns: 3,
  measuredReplyTurns: 2,
  measuredFirstSoundTurns: 1,
  agentFailedTurns: 1,
  unmeasuredReplyTurns: 0,
  agentTimedOutTurns: 1,
  turnsWithoutAgent: 0,
  callerTurnsDiscarded: 0,
  p50AgentMs: 1200,
  maxAgentMs: 8000,
  p50ReplyMs: 1500,
  maxReplyMs: 1500,
  p50FirstSoundMs: 600,
  maxFirstSoundMs: 600,
});
const agentStored = () => ({ kind: "agent", ...agentBody() });
const latencyBody = () => ({
  v: 1,
  turns: [{ t_ms: 1000, reply_ms: 700 }, { t_ms: 5000, reply_ms: 1100 }],
  totalTurns: 2,
  measuredReplyTurns: 2,
  measuredFirstSoundTurns: 0,
  unmeasuredReplyTurns: 0,
  p50ReplyMs: 1100,
  maxReplyMs: 1100,
  p50FirstSoundMs: null,
  maxFirstSoundMs: null,
});

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const endRoute = await import("../../app/api/calls/end/route");
  const detailRoute = await import("../../app/api/dashboard/calls/[id]/route");
  const listRoute = await import("../../app/api/dashboard/calls/route");
  const { AGENT_METHOD, FIRST_SOUND_METHOD, REPLY_METHOD } = await import("../../lib/calls/turn-metrics");
  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const rows = <T>(r: unknown) => (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];
  const g = globalThis as { __campgateSession?: { user: { id: string } } | null };

  await exec(sql`INSERT INTO users (id, email, password_hash, display_name, subscription_plan, subscription_status, role)
    VALUES (${ACC}, 'tm@turn-metrics.example.com', 'x', 'Turn Metrics Mock', 'premium', 'active', 'user'),
           (${ADMIN}, 'admin@turn-metrics.example.com', 'x', 'Admin Mock', 'premium', 'active', 'admin')`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language)
    VALUES (${ACC}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en')`);
  await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${ACC}, ${LINE})`);

  let n = 0;
  /** POSTs a calls/end body (empty transcript) and returns the new calls.id. */
  const end = async (extra: Record<string, unknown>): Promise<string> => {
    n++;
    const req = new NextRequest("http://localhost/api/calls/end", {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": "test-internal-secret" },
      body: JSON.stringify({
        fromNumber: CALLER,
        toNumber: LINE,
        transcript: [],
        durationSeconds: 30,
        realtimeProvider: "openai",
        realtimeModel: "gpt-realtime",
        callId: `room-mock-tm-${n}`,
        ...extra,
      }),
    });
    const res = await endRoute.POST(req);
    assert.equal(res.status, 200, `calls/end #${n} → 200`);
    const body = (await res.json()) as { callId: string };
    return body.callId;
  };
  const stored = async (id: string) =>
    rows<{ turn_metrics: unknown }>(await exec(sql`SELECT turn_metrics FROM calls WHERE id = ${id}::uuid`))[0].turn_metrics;
  /** Every column but the per-call ones, as text (for the byte comparison). */
  const rowText = async (id: string) =>
    rows<{ t: string }>(
      await exec(sql`SELECT (to_jsonb(c) - 'id' - 'created_at' - 'call_id')::text AS t FROM calls c WHERE id = ${id}::uuid`),
    )[0].t;
  const mismatchEvents = async () =>
    rows<{ metadata: Record<string, unknown>; message: string }>(
      await exec(sql`SELECT metadata, message FROM events WHERE event = 'turn_metrics_mismatch' ORDER BY created_at`),
    );

  // ── 1. calls/end ──────────────────────────────────────────────────────
  const absent = await end({});
  assert.equal(await stored(absent), null, "absent → NULL");
  const absentRow = await rowText(absent);
  for (const [label, extra] of [
    ["invalid turnMetrics", { turnMetrics: { ...agentBody(), extra: 1 } }],
    ["51 turns", { turnMetrics: { ...agentBody(), turns: Array.from({ length: 51 }, (_, i) => ({ t_ms: i })), totalTurns: 60 } }],
    ["out of range", { latencyMetrics: { ...latencyBody(), turns: [{ t_ms: 1, reply_ms: 60_001 }] } }],
    ["a string", { turnMetrics: "fast" }],
    ["both fields", { turnMetrics: agentBody(), latencyMetrics: latencyBody() }],
    ["a broken partition", { turnMetrics: { ...agentBody(), turnsWithoutAgent: 1 } }],
  ] as const) {
    const id = await end(extra as Record<string, unknown>);
    assert.equal(await stored(id), null, `${label} → NULL`);
    assert.equal(await rowText(id), absentRow, `${label} → the absent row, byte-identical`);
  }
  assert.equal((await mismatchEvents()).length, 0, "no mismatch event for absent / invalid bodies");

  const agentId = await end({ turnMetrics: agentBody() });
  assert.deepEqual(await stored(agentId), agentStored(), "turnMetrics → kind agent");
  const latencyId = await end({ latencyMetrics: latencyBody() });
  assert.deepEqual(await stored(latencyId), { kind: "latency", ...latencyBody() }, "latencyMetrics → kind latency");
  assert.equal((await mismatchEvents()).length, 0, "consistent summaries: no mismatch event");

  const wrongId = await end({ turnMetrics: { ...agentBody(), p50AgentMs: 800, maxAgentMs: 1200, maxReplyMs: 2000 } });
  const wrong = (await stored(wrongId)) as Record<string, unknown>;
  assert.equal(wrong.p50AgentMs, 1200, "recomputed p50 stored");
  assert.equal(wrong.maxReplyMs, 1500, "recomputed max stored");
  assert.equal(wrong.maxAgentMs, 8000, "the timed-out turn counts in max");
  const ev = await mismatchEvents();
  assert.equal(ev.length, 1, "ONE mismatch event");
  assert.deepEqual(ev[0].metadata, {
    callId: wrongId,
    kind: "agent",
    sent: { p50AgentMs: 800, maxAgentMs: 1200, p50ReplyMs: 1500, maxReplyMs: 2000, p50FirstSoundMs: 600, maxFirstSoundMs: 600 },
    recomputed: { p50AgentMs: 1200, maxAgentMs: 8000, p50ReplyMs: 1500, maxReplyMs: 1500, p50FirstSoundMs: 600, maxFirstSoundMs: 600 },
  }, "the mismatch event: numbers only");

  // ── 2. The detail route ───────────────────────────────────────────────
  const detail = async (id: string, as: string, asUserId?: string) => {
    g.__campgateSession = { user: { id: as } };
    const q = asUserId ? `?asUserId=${asUserId}` : "";
    const res = await detailRoute.GET(new NextRequest(`http://localhost/api/dashboard/calls/${id}${q}`), {
      params: Promise.resolve({ id }),
    });
    assert.equal(res.status, 200, `detail ${id} → 200`);
    return (await res.json()) as Record<string, unknown>;
  };
  const expectedTimes = {
    method: { agent: AGENT_METHOD, reply: REPLY_METHOD, firstSound: FIRST_SOUND_METHOD },
    mode: "voice",
    totalTurns: 4,
    measuredAgentTurns: 3,
    measuredReplyTurns: 2,
    agentFailedTurns: 1,
    unmeasuredReplyTurns: 0,
    agentTimedOutTurns: 1,
    turnsWithoutAgent: 0,
    callerTurnsDiscarded: 0,
    p50AgentMs: 1200,
    maxAgentMs: 8000,
    p50ReplyMs: 1500,
    maxReplyMs: 1500,
    measuredFirstSoundTurns: 1,
    p50FirstSoundMs: 600,
    maxFirstSoundMs: 600,
    turns: [
      { agentMs: 800, replyMs: 1500 },
      { agentMs: 1200 },
      { agentMs: 8000, replyMs: 900, firstSoundMs: 600, agentTimedOut: true, heldWithFiller: true },
      {},
    ],
  };
  {
    const d = await detail(agentId, ACC);
    assert.deepEqual(d.responseTimes, expectedTimes, "tenant: kind agent → responseTimes");
    assert.equal((d.responseTimes as { method: { agent: string } }).method.agent, "request sent → answer received (a timeout counts as the time waited), measured by Vox Tamara's server");
    assert.ok(!("adminTurnMetrics" in d), "tenant: no adminTurnMetrics key");
  }
  {
    const d = await detail(latencyId, ACC);
    assert.equal(d.responseTimes, null, "tenant: kind latency → null");
    assert.ok(!("adminTurnMetrics" in d), "tenant: kind latency is never served");
    // Structural check, not a substring one: a random id or timestamp in the
    // body may contain the digits "1100" by chance (a flaky failure seen 30/11).
    assert.ok(!hasKey(d, "reply_ms") && !hasNumber(d, 1100) && !hasNumber(d, 700), "tenant: no latency number in the body");
  }
  let noModeId = "";
  {
    const d = await detail(absent, ACC);
    assert.equal(d.responseTimes, null, "old call (NULL) → null");
    // A call without a recorded mode (older worker): served mode null (the neutral label).
    const { mode: _mode, ...noMode } = agentBody();
    void _mode;
    noModeId = await end({ turnMetrics: noMode });
    const nm = (await detail(noModeId, ACC)).responseTimes as { mode: unknown } | null;
    assert.ok(nm, "no mode: still served");
    assert.equal(nm.mode, null, "no mode → null");
    const badModeId = await end({ turnMetrics: { ...agentBody(), mode: "sales" } });
    assert.equal(((await detail(badModeId, ACC)).responseTimes as { mode: unknown }).mode, null, "an unknown mode → absent → null");
  }
  // A hand-written old-shaped / corrupt stored value is served as null.
  await exec(sql`UPDATE calls SET turn_metrics = '{"kind":"agent","v":1}'::jsonb WHERE id = ${absent}::uuid`);
  assert.equal((await detail(absent, ACC)).responseTimes, null, "unreadable stored value → null");
  await exec(sql`UPDATE calls SET turn_metrics = NULL WHERE id = ${absent}::uuid`);
  {
    const a = await detail(latencyId, ADMIN, ACC);
    assert.equal(a.responseTimes, null, "admin: responseTimes stays customer-facing (latency → null)");
    assert.deepEqual(a.adminTurnMetrics, { kind: "latency", ...latencyBody() }, "admin: latency visible");
    const b = await detail(agentId, ADMIN, ACC);
    assert.deepEqual(b.responseTimes, expectedTimes);
    assert.deepEqual(b.adminTurnMetrics, agentStored(), "admin: agent metrics visible");
    const c = await detail(absent, ADMIN, ACC);
    assert.equal(c.adminTurnMetrics, null, "admin: old call → null");
  }

  // ── 3. The list: responseSummary per row, read from the row's own column ─
  const expectedSummary = {
    mode: "voice",
    totalTurns: 4,
    measuredReplyTurns: 2,
    p50ReplyMs: 1500,
    maxReplyMs: 1500,
    agentFailedTurns: 1,
    unmeasuredReplyTurns: 0,
    turnsWithoutAgent: 0,
  };
  const list = async (as: string, query = "") => {
    g.__campgateSession = { user: { id: as } };
    const res = await listRoute.GET(new NextRequest(`http://localhost/api/dashboard/calls${query}`));
    assert.equal(res.status, 200, `list ${query} → 200`);
    const text = await res.text();
    return { text, body: JSON.parse(text) as { items: Array<Record<string, unknown>> } };
  };
  for (const query of ["", "?outcome=conversation"]) {
    const { text, body } = await list(ACC, query);
    const byId = new Map(body.items.map((i) => [i.id as string, i]));
    assert.equal(byId.size, n, `${query || "unfiltered"}: every posted call listed`);
    for (const i of body.items) assert.ok("responseSummary" in i, "every row has responseSummary");
    assert.deepEqual(byId.get(agentId)!.responseSummary, expectedSummary, `${query || "unfiltered"}: kind agent → responseSummary`);
    assert.deepEqual(Object.keys(byId.get(agentId)!.responseSummary as object).sort(), Object.keys(expectedSummary).sort(), "exactly the summary keys");
    assert.equal(byId.get(latencyId)!.responseSummary, null, "kind latency → null");
    assert.equal(byId.get(absent)!.responseSummary, null, "old call (NULL) → null");
    assert.equal((byId.get(noModeId)!.responseSummary as { mode: unknown }).mode, null, "no mode → null");
    assert.equal((byId.get(wrongId)!.responseSummary as { maxReplyMs: unknown }).maxReplyMs, 1500, "the stored (recomputed) figure");
    assert.ok(!/"turns"|"method"|callerTurnsDiscarded|p50AgentMs|FirstSound|responseTimes|turn_metrics|agent_ms|reply_ms|adminTurnMetrics/.test(text), "detail-only fields never in the list");
  }
  // An unreadable stored value → null.
  await exec(sql`UPDATE calls SET turn_metrics = '{"kind":"agent","v":1,"totalTurns":"4"}'::jsonb WHERE id = ${absent}::uuid`);
  assert.equal(new Map((await list(ACC)).body.items.map((i) => [i.id, i])).get(absent)!.responseSummary, null, "unreadable → null");
  await exec(sql`UPDATE calls SET turn_metrics = NULL WHERE id = ${absent}::uuid`);

  // No extra query: the number of statements of a list request does not grow
  // with the number of rows (OTHER has 1 call, ACC has ${n}).
  const OTHER = "00000000-0000-4000-8000-0000000d7002";
  await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${OTHER}, 'tm-other@turn-metrics.example.com', 'x', 'user')`);
  // created_at 1 s back: the list's period ends at the JS "now" (ms), which
  // can fall inside the same millisecond as a Postgres now() (µs) insert.
  await exec(sql`INSERT INTO calls (user_id, from_number, to_number, duration_seconds, turn_metrics, created_at)
    VALUES (${OTHER}, ${CALLER}, '+15550000702', 30, ${JSON.stringify(agentStored())}::jsonb, now() - interval '1 second')`);
  const realExecute = db.execute.bind(db);
  let statements = 0;
  (db as { execute: unknown }).execute = (...args: Parameters<typeof db.execute>) => {
    statements++;
    return realExecute(...args);
  };
  const countFor = async (as: string, query = "") => {
    statements = 0;
    const { body } = await list(as, query);
    return { statements, rows: body.items.length, body };
  };
  const one = await countFor(OTHER);
  const many = await countFor(ACC);
  assert.equal(one.rows, 1);
  assert.deepEqual(one.body.items[0].responseSummary, { ...expectedSummary }, "a directly stored row reads the same");
  assert.equal(many.rows, n);
  assert.equal(many.statements, one.statements, `list: ${one.statements} statements for 1 row and for ${n} rows (no N+1)`);
  const oneF = await countFor(OTHER, "?outcome=conversation");
  const manyF = await countFor(ACC, "?outcome=conversation");
  assert.equal(manyF.statements, oneF.statements, "filtered list: no N+1");
  (db as { execute: unknown }).execute = realExecute;

  console.log(`turn-metrics-db: ${n} calls/end posts, detail tenant + admin, list responseSummary + no N+1 — all assertions passed`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

/** true when any object key in `v` (deeply) equals `key`. */
function hasKey(v: unknown, key: string): boolean {
  if (Array.isArray(v)) return v.some((x) => hasKey(x, key));
  if (v && typeof v === "object") return Object.entries(v).some(([k, x]) => k === key || hasKey(x, key));
  return false;
}

/** true when any NUMBER value in `v` (deeply) equals `n` (strings are ignored: ids, dates). */
function hasNumber(v: unknown, n: number): boolean {
  if (typeof v === "number") return v === n;
  if (Array.isArray(v)) return v.some((x) => hasNumber(x, n));
  if (v && typeof v === "object") return Object.values(v).some((x) => hasNumber(x, n));
  return false;
}
