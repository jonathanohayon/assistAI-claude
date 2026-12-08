// The admin "coût réel par minute" tile (lib/finance/real-cost.ts) against a
// THROWAWAY Postgres, the real SQL at FIXED instants, then the real route
// (GET /api/admin/real-cost-per-minute):
//   1. window: a call at exactly now − 30 days is in, one second older is out,
//      one second after now is out;
//   2. duration: 20 s is in, 19 s is out; an is_test call is out;
//   3. « sans mesure »: no call_metrics, call_metrics without usage.costUsd,
//      a non-numeric costUsd, an empty call_id → counted apart, never a zero;
//   4. Σ / mean / median / p10–p90 on a hand-computed set;
//   5. the join: the call's LATEST call_metrics with the same call id AND the
//      same account; another account's or another call's never mixes in;
//   6. per (engine, model) groups; provider/model from the call row, else
//      from usage; OpenAI / xAI / Gemini side by side;
//   7. « échantillon faible » at 19 vs 20 calls;
//   8. the route: admin 200, tenant 403, signed out 401, no figures in a refusal;
//   9. the lookup can use an events index (EXPLAIN with seq scans disabled).
// Plain `npm test` skips it. Run it with:  bash scripts/real-cost-per-minute-db.sh
// (both TZ=UTC and TZ=Asia/Jerusalem). Only a 127.0.0.1/localhost URL is
// accepted; DATABASE_URL is never read from the shell. Mock data only.

import assert from "node:assert/strict";

const url = process.env.REAL_COST_DB_TEST_URL;
if (!url) {
  console.log("skip: real cost per minute DB part (no REAL_COST_DB_TEST_URL — see scripts/real-cost-per-minute-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/real-cost-per-minute-db.sh");
process.env.DATABASE_URL = url;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const T1 = id(0x01);
const T2 = id(0x02);

// Fixed instants, each window spanning an Israel DST edge (2026-10-25, 2027-03-26).
const NOW = new Date("2026-11-08T12:00:00.000Z");
const SINCE = new Date("2026-10-09T12:00:00.000Z"); // NOW − 30 × 24 h
const NOW2 = new Date("2027-04-10T09:30:00.000Z");
const sec = (d: Date, s: number) => new Date(d.getTime() + s * 1000);

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { loadRealCostPerMinute, realCostQuery } = await import("../../lib/finance/real-cost");
  const policy = await import("../../lib/finance/real-cost-policy");
  const route = await import("../../app/api/admin/real-cost-per-minute/route");

  assert.equal(NOW.getTime() - SINCE.getTime(), policy.REAL_COST_WINDOW_MS);

  for (const [uid, role] of [[ADMIN, "admin"], [T1, "user"], [T2, "user"]] as const)
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${uid}, ${`${uid.slice(-2)}@realcost.example.test`}, 'x', ${role})`);

  type CallOpts = { isTest?: boolean };
  const call = (uid: string, callId: string, seconds: number, provider: string | null, model: string | null, at: Date, o: CallOpts = {}) =>
    db.execute(sql`INSERT INTO calls (user_id, call_id, from_number, to_number, duration_seconds, realtime_provider, realtime_model, is_test, created_at)
                   VALUES (${uid}, ${callId}, '+15550000401', '+15550000402', ${seconds}, ${provider}, ${model}, ${o.isTest ?? false}, ${at.toISOString()})`);
  const metrics = (uid: string | null, callId: string, usage: Record<string, unknown> | null, at: Date) =>
    db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
                   VALUES (${uid}, 'latency', 'call_metrics', 'mock metrics',
                           ${JSON.stringify({ callId, ...(usage ? { usage } : {}) })}::jsonb, ${at.toISOString()})`);
  const u = (provider: string, model: string, costUsd: unknown, pricing = "tokens") => ({ provider, model, inputTokens: 10, outputTokens: 10, cachedInputTokens: 0, costUsd, pricing });
  const mid = sec(SINCE, 10 * 86400);

  // ── Group A: T1 openai / gpt-realtime-2, five measured calls ────────────
  // per-call $/min: a1 0.06, a2 0.10, a3 0.08, a4 0.15, a5 0.02
  await call(T1, "a1", 60, "openai", "gpt-realtime-2", SINCE); // exactly now − 30 days: IN
  await metrics(T1, "a1", u("openai", "gpt-realtime-2", 0.06), SINCE);
  await metrics(T2, "a1", u("openai", "gpt-realtime-2", 99), sec(SINCE, 5)); // another account, same call id, later: never used
  await call(T1, "a2", 120, "openai", "gpt-realtime-2", mid);
  await metrics(T1, "a2", u("openai", "gpt-realtime-2", 77), sec(mid, -5)); // older call_metrics of the call
  await metrics(T1, "a2", u("openai", "gpt-realtime-2", 0.2), mid); // the latest one wins
  await call(T1, "a3", 30, "openai", "gpt-realtime-2", mid);
  await metrics(T1, "a3", u("openai", "gpt-realtime-2", 0.04), mid);
  await call(T1, "a4", 20, "openai", "gpt-realtime-2", mid); // exactly 20 s: IN
  await metrics(T1, "a4", u("openai", "gpt-realtime-2", 0.05), mid);
  await call(T1, "a5", 300, "openai", "gpt-realtime-2", NOW); // exactly now: IN
  await metrics(T1, "a5", u("openai", "gpt-realtime-2", 0.1), NOW);
  // Out of the figures entirely (neither measured nor « sans mesure »):
  await call(T1, "x-old", 60, "openai", "gpt-realtime-2", sec(SINCE, -1)); // one second older than the window
  await metrics(T1, "x-old", u("openai", "gpt-realtime-2", 50), sec(SINCE, -1));
  await call(T1, "x-future", 60, "openai", "gpt-realtime-2", sec(NOW, 1)); // one second after now
  await metrics(T1, "x-future", u("openai", "gpt-realtime-2", 50), sec(NOW, 1));
  await call(T1, "x-19", 19, "openai", "gpt-realtime-2", mid); // 19 s
  await metrics(T1, "x-19", u("openai", "gpt-realtime-2", 50), mid);
  await call(T1, "x-test", 120, "openai", "gpt-realtime-2", mid, { isTest: true }); // a test session
  await metrics(T1, "x-test", u("openai", "gpt-realtime-2", 50), mid);
  await call(T1, "x-test-nometric", 120, "openai", "gpt-realtime-2", mid, { isTest: true }); // not « sans mesure » either
  // A call_metrics of ANOTHER call of the same account: joins nothing.
  await metrics(T1, "no-such-call", u("openai", "gpt-realtime-2", 50), mid);
  // « Sans mesure » in group A:
  await call(T1, "s1", 60, "openai", "gpt-realtime-2", mid); // no call_metrics at all
  await call(T1, "s2", 60, "openai", "gpt-realtime-2", mid);
  await metrics(T1, "s2", { provider: "openai", model: "gpt-realtime-2", inputTokens: 5 }, mid); // usage, no costUsd
  await call(T1, "s3", 60, "openai", "gpt-realtime-2", mid);
  await metrics(T1, "s3", u("openai", "gpt-realtime-2", "0.5"), mid); // costUsd not a number
  await call(T1, "", 60, "openai", "gpt-realtime-2", mid); // empty call id: never joins...
  await metrics(T1, "", u("openai", "gpt-realtime-2", 50), mid); // ...even with an empty-id event
  await call(T1, "s5", 60, "openai", "gpt-realtime-2", mid);
  await metrics(T2, "s5", u("openai", "gpt-realtime-2", 50), mid); // only another account's call_metrics
  await call(T1, "s6", 60, "openai", "gpt-realtime-2", mid);
  await metrics(T1, "s6", null, mid); // call_metrics without usage

  // ── Other groups ────────────────────────────────────────────────────────
  // xAI per minute: three calls at $0.05/min.
  for (const [k, s] of [["x1", 60], ["x2", 120], ["x3", 180]] as const) {
    await call(T1, k, s, "xai", "grok-voice-3.0", mid);
    await metrics(T1, k, u("xai", "grok-voice-3.0", (s / 60) * 0.05, "per_minute"), mid);
  }
  // Gemini: one call at $0.06/min.
  await call(T1, "g1", 90, "gemini", "gemini-3.8-live", mid);
  await metrics(T1, "g1", u("gemini", "gemini-3.8-live", 0.09), mid);
  // No engine on the call row → the call_metrics usage names it.
  await call(T1, "g2", 60, null, null, mid);
  await metrics(T1, "g2", u("gemini", "gemini-old", 0.12), mid);
  // T2: its own call, another model → its own group, T1's never mixes in.
  await call(T2, "a1", 60, "openai", "gpt-realtime-mini", mid); // SAME call id as T1's a1
  await metrics(T2, "a1", u("openai", "gpt-realtime-mini", 0.03), mid);
  // Only unmeasured calls: figures null, never 0.
  await call(T2, "m1", 45, "openai", "gpt-realtime-1.5", mid);

  // ── 1–6: the figures at NOW ─────────────────────────────────────────────
  const res = await loadRealCostPerMinute(NOW);
  assert.equal(res.since, SINCE.toISOString());
  assert.equal(res.until, NOW.toISOString());
  assert.equal(res.windowDays, 30);
  assert.equal(res.minCallSeconds, 20);
  const pick = (r: (typeof res.rows)[number]) => [
    r.provider, r.model, r.calls, r.unmeasured, r.minutes, r.costUsd, r.costPerMinuteUsd,
    r.meanPerCallUsd, r.medianPerCallUsd, r.p10PerCallUsd, r.p90PerCallUsd, r.lowSample, r.tokenPriced,
  ];
  assert.deepEqual(res.rows.map(pick), [
    // Σ 0.45 / (530 s / 60) = 0.050943…; mean 0.41 / 5 = 0.082; median 0.08;
    // p10 = 0.02 + 0.4 × (0.06 − 0.02) = 0.036; p90 = 0.10 + 0.6 × (0.15 − 0.10) = 0.13
    ["openai", "gpt-realtime-2", 5, 6, 8.83, 0.45, 0.0509, 0.082, 0.08, 0.036, 0.13, true, true],
    ["openai", "gpt-realtime-mini", 1, 0, 1, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03, true, true],
    ["openai", "gpt-realtime-1.5", 0, 1, 0, 0, null, null, null, null, null, true, true],
    ["xai", "grok-voice-3.0", 3, 0, 6, 0.3, 0.05, 0.05, 0.05, 0.05, 0.05, true, false],
    ["gemini", "gemini-3.8-live", 1, 0, 1.5, 0.09, 0.06, 0.06, 0.06, 0.06, 0.06, true, true],
    ["gemini", "gemini-old", 1, 0, 1, 0.12, 0.12, 0.12, 0.12, 0.12, 0.12, true, true],
  ]);
  // s1, s2, s3, the empty id, s5, s6 in group A + m1: never a zero cost.
  assert.equal(res.unmeasuredTotal, 7, "« sans mesure » counted apart (6 + 1)");

  // The window slid by one second: a1 (exactly 30 days old at NOW) drops out.
  const later = await loadRealCostPerMinute(sec(NOW, 1));
  const a = later.rows.find((r) => r.model === "gpt-realtime-2")!;
  assert.equal(a.calls, 5 - 1 + 1, "a1 out, x-future (now in the window) in");
  assert.equal(a.costUsd, 50.39);

  // ── 7: « échantillon faible » at 19 vs 20 calls (NOW2 window, disjoint) ──
  const mid2 = sec(NOW2, -86400);
  for (let i = 0; i < 19; i++) {
    await call(T1, `n19-${i}`, 60, "openai", "m-19", mid2);
    await metrics(T1, `n19-${i}`, u("openai", "m-19", 0.05), mid2);
  }
  for (let i = 0; i < 20; i++) {
    await call(T1, `n20-${i}`, 60, "xai", "m-20", mid2);
    await metrics(T1, `n20-${i}`, u("xai", "m-20", 0.05, "per_minute"), mid2);
  }
  const res2 = await loadRealCostPerMinute(NOW2);
  assert.deepEqual(res2.rows.map((r) => [r.model, r.calls, r.lowSample]), [["m-19", 19, true], ["m-20", 20, false]]);
  assert.equal(policy.LOW_SAMPLE_MIN_CALLS, 20);

  // ── 8: the route ────────────────────────────────────────────────────────
  // Route uses the real clock: one measured call one hour ago.
  const recent = new Date(Date.now() - 3600_000);
  await call(T1, "r1", 120, "openai", "gpt-realtime-2", recent);
  await metrics(T1, "r1", u("openai", "gpt-realtime-2", 0.2), recent);
  g.__campgateSession = { user: { id: ADMIN } };
  const ok = await route.GET();
  assert.equal(ok.status, 200);
  const body = await ok.json();
  const r1 = body.rows.find((r: { model: string }) => r.model === "gpt-realtime-2");
  assert.ok(r1 && r1.calls >= 1 && r1.costPerMinuteUsd !== null, "admin sees the figures");
  g.__campgateSession = { user: { id: T1 } };
  const forbidden = await route.GET();
  assert.equal(forbidden.status, 403);
  const fb = await forbidden.text();
  assert.doesNotMatch(fb, /rows|costUsd|gpt-|grok|openai|xai/, "a tenant gets no figure, no engine name");
  g.__campgateSession = null;
  const anon = await route.GET();
  assert.equal(anon.status, 401);
  assert.doesNotMatch(await anon.text(), /rows|costUsd|gpt-|grok|openai|xai/);

  // ── 9: the call_metrics lookup can use an events index ─────────────────
  const plan = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL enable_seqscan = off`);
    const r = await tx.execute(sql`EXPLAIN ${realCostQuery(NOW)}`);
    return (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows).map((x) => Object.values(x as object)[0]).join("\n");
  });
  assert.match(plan, /events_call_id_idx|events_user_event_created_idx/, `events index usable:\n${plan}`);

  console.log("ALL REAL COST PER MINUTE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
