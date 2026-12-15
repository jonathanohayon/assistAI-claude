// #675 the MEASURED per-minute figure against a THROWAWAY Postgres, through
// the real SQL (lib/finance/measured-per-minute-storage.ts) and the real admin
// route (GET /api/admin/product-catalogue):
//   1. the window, at a FIXED instant: an event 1 s inside the 30 days counts,
//      one exactly 30 days old counts (from is inclusive), one 1 s older and
//      one at `now` (to is exclusive) do not;
//   2. ONE row per call: a call reported by two events is one call, its
//      seconds and costs summed; events of different calls stay apart;
//   3. missing / zero cost: the row comes back with costUsd null / 0, and the
//      fold leaves it out of BOTH sums (presence: the same row with a cost
//      counts);
//   4. the engine / model come from the event, else the reported call
//      (Finance's own rule), and never the voice-try account (presence: the
//      same event on a customer counts);
//   5. the route: the admin catalogue's option for that model carries
//      `cost.source = "measured"` with the expected figure.
// Plain `npm test` skips it. Run it with:  bash scripts/measured-per-minute-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read
// from the shell. Mock data only (example.test, +1555).

import assert from "node:assert/strict";

const url = process.env.MEASURED_PER_MINUTE_DB_TEST_URL;
if (!url) {
  console.log("skip: measured per-minute DB part (no MEASURED_PER_MINUTE_DB_TEST_URL — see scripts/measured-per-minute-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/measured-per-minute-db.sh");
process.env.DATABASE_URL = url;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const T1 = id(0x01);
const T2 = id(0x02);

const NOW = new Date("2026-12-10T12:00:00.000Z"); // fixed instant
const DAY = 86_400_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { loadMeasuredCallRows } = await import("../../lib/finance/measured-per-minute-storage");
  const { foldMeasuredPerMinute, measuredFor, MEASURED_WINDOW_DAYS } = await import("../../lib/finance/measured-per-minute");
  const { TRY_ACCOUNT_ID } = await import("../../lib/voice-try/ids");

  for (const [uid, role] of [[ADMIN, "admin"], [T1, "user"], [T2, "user"]] as const)
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${uid}, ${`${uid.slice(-2)}@measured.example.test`}, 'x', ${role})`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${TRY_ACCOUNT_ID}, 'try@measured.example.test', 'x', 'user') ON CONFLICT (id) DO NOTHING`);

  const usage = (uid: string, at: string, meta: Record<string, unknown>) =>
    db.execute(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
                   VALUES (${uid}, 'agent', 'openai_usage', 'mock usage', ${JSON.stringify(meta)}::jsonb, ${at})`);
  const callRow = (uid: string, callId: string, provider: string, model: string, at: string) =>
    db.execute(sql`INSERT INTO calls (user_id, call_id, from_number, to_number, duration_seconds, realtime_provider, realtime_model, created_at)
                   VALUES (${uid}, ${callId}, '+15550000401', '+15550000402', 60, ${provider}, ${model}, ${at})`);
  const clear = () => db.execute(sql`DELETE FROM events WHERE event = 'openai_usage'`);
  const rows = () => loadMeasuredCallRows(NOW);
  const OAI = "gpt-realtime-2.1";
  const ev = (callId: string, seconds: number, costUsd: number | null, extra: Record<string, unknown> = {}) => ({
    callId,
    provider: "openai",
    model: OAI,
    durationSeconds: seconds,
    ...(costUsd === null ? {} : { costUsd }),
    ...extra,
  });

  // ── 1. The window at a fixed instant ────────────────────────────────────
  await clear();
  const W = MEASURED_WINDOW_DAYS * DAY;
  await usage(T1, ago(W - 1000), ev("in-1s", 60, 0.1));
  await usage(T1, ago(W), ev("edge-from", 60, 0.1));
  await usage(T1, ago(W + 1000), ev("out-old", 60, 0.1));
  await usage(T1, ago(0), ev("out-now", 60, 0.1));
  await usage(T1, ago(1000), ev("in-recent", 60, 0.1));
  const r1 = await rows();
  assert.equal(r1.length, 3, `3 calls in the window, got ${r1.length}`);
  ok("window: (now − 30 d) inclusive … now exclusive, at a fixed instant (1 s each side)");

  // ── 2. One row per call ─────────────────────────────────────────────────
  await clear();
  await usage(T1, ago(DAY), ev("two-events", 100, 0.1));
  await usage(T1, ago(DAY - 1000), ev("two-events", 50, 0.05));
  await usage(T1, ago(DAY), ev("other", 30, 0.03));
  const r2 = (await rows()).sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0));
  assert.equal(r2.length, 2, "two calls");
  assert.equal(r2[0]!.seconds, 150);
  assert.ok(Math.abs(r2[0]!.costUsd! - 0.15) < 1e-9);
  assert.equal(r2[1]!.seconds, 30);
  ok("one row per call: a call's two events summed; another call apart");

  // ── 3. Missing / zero cost ──────────────────────────────────────────────
  await clear();
  for (let i = 0; i < 10; i++) await usage(T1, ago(DAY), ev(`c${i}`, 180, 0.12)); // 30 min, $1.20 → $0.04 / min
  await usage(T1, ago(DAY), ev("zero", 600, 0));
  await usage(T1, ago(DAY), ev("missing", 600, null));
  const r3 = await rows();
  assert.equal(r3.length, 12, "the zero / missing calls come back from SQL");
  assert.equal(r3.find((r) => r.seconds === 600 && r.costUsd === null)?.costUsd, null, "missing → null");
  assert.equal(r3.filter((r) => r.costUsd === 0).length, 1, "zero → 0");
  const f3 = measuredFor(foldMeasuredPerMinute(r3), "openai", OAI)!;
  assert.equal(f3.calls, 10);
  assert.equal(f3.minutes, 30);
  assert.ok(Math.abs(f3.usdPerMinute - 0.04) < 1e-9, `got ${f3.usdPerMinute}`);
  // Presence: give the zero call a cost → it counts, the figure moves.
  await db.execute(sql`UPDATE events SET metadata = jsonb_set(metadata, '{costUsd}', '0.5') WHERE metadata->>'callId' = 'zero'`);
  const f3b = measuredFor(foldMeasuredPerMinute(await rows()), "openai", OAI)!;
  assert.equal(f3b.calls, 11, "sensor: a costed call counts");
  assert.notEqual(Math.round(f3b.usdPerMinute * 1e6), Math.round(f3.usdPerMinute * 1e6));
  ok("missing / zero cost → out of both sums (presence: the same call with a cost counts)");

  // ── 4. Engine / model from the call; never the try account ──────────────
  await clear();
  await callRow(T1, "via-call", "xai", "grok-voice-3.0", ago(DAY));
  await usage(T1, ago(DAY), { callId: "via-call", durationSeconds: 120, costUsd: 0.16 });
  // T2 reuses the call id: T1's call row must not be used for it.
  await usage(T2, ago(DAY), { callId: "via-call", durationSeconds: 120, costUsd: 0.2 });
  const r4 = await rows();
  assert.ok(r4.some((r) => r.provider === "xai" && r.model === "grok-voice-3.0" && r.seconds === 120), "T1's event → its call's engine + model");
  assert.ok(r4.some((r) => r.provider === "unknown" && Math.abs((r.costUsd ?? 0) - 0.2) < 1e-9), "T2's event: no call of its own → unknown");
  await clear();
  await usage(TRY_ACCOUNT_ID, ago(DAY), ev("try", 60, 0.1));
  assert.equal((await rows()).length, 0, "the voice-try account's usage is never read");
  await usage(T1, ago(DAY), ev("try", 60, 0.1));
  assert.equal((await rows()).length, 1, "sensor: the same event on a customer is read");
  ok("engine / model via the reported call (same tenant only); never the voice-try account");

  // ── 5. The admin catalogue route ────────────────────────────────────────
  // The route reads `new Date()`: events 1 day before the real clock, far from both edges.
  await clear();
  const recent = new Date(Date.now() - DAY).toISOString();
  for (let i = 0; i < 10; i++)
    await usage(T1, recent, { callId: `g${i}`, provider: "xai", model: "grok-voice-3.0", durationSeconds: 180, costUsd: 0.3 }); // 30 min, $3 → $0.10 / min
  const route = await import("../../app/api/admin/product-catalogue/route");
  g.__campgateSession = { user: { id: ADMIN } };
  const res = await route.GET();
  assert.equal(res.status, 200);
  const body = (await res.json()) as { engineOptions: Record<string, { options: Array<{ engine: string; cost?: { source: string; usdPerMinute: number; calls?: number; minutes?: number; windowDays?: number } | null }> }> };
  const xai = Object.values(body.engineOptions).flatMap((p) => p.options).filter((o) => o.engine === "xai");
  assert.ok(xai.length > 0, "sensor: the catalogue has an xAI option");
  for (const o of xai) {
    assert.equal(o.cost?.source, "measured");
    assert.ok(Math.abs(o.cost!.usdPerMinute - 0.1) < 1e-9);
    assert.deepEqual([o.cost!.calls, o.cost!.minutes, o.cost!.windowDays], [10, 30, 30]);
  }
  const oai = Object.values(body.engineOptions).flatMap((p) => p.options).filter((o) => o.engine === "openai");
  assert.ok(oai.length > 0 && oai.every((o) => o.cost?.source !== "measured"), "presence: OpenAI has no calls → not measured");
  ok("route: the admin catalogue's xAI options are measured ($0.10 / min, 10 calls, 30 min, 30 d); OpenAI is not");

  console.log(`measured-per-minute-db: all assertions passed (${groups} groups)`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
