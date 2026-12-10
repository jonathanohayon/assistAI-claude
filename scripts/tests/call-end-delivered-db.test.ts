// POST /api/calls/end and the « call-end not delivered » recovery
// (lib/agent/call-end-alert.ts) — the REAL route handler against a THROWAWAY
// Postgres:
//   1. PROBE: an announced incident (app_settings `call_end_state:<userId>`)
//      is recovered by a successful call-end: ONE « Call-end delivered again »
//      (info), the row deleted; the route's answer is the one it gives
//      without an incident;
//   2. no incident → no alert, the same answer;
//   3. a test session (isTest) stores its row too: it recovers as well;
//   4. a HANGING state read / alert → the same answer, not delayed;
//   5. a THROWING (even synchronously) handler → the same answer.
// The worker-facing answers compared: status + every key but the generated
// row id. Paths with no LLM call (empty transcript, test session).
//
// Nothing leaves the process: global fetch is replaced BEFORE any module loads
// and every URL throws. Skipped in a plain `npm test`. Run with:
//   bash scripts/call-end-delivered-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read.
// Mock data only (+1555…, "Demo Salon").

import assert from "node:assert/strict";

const url = process.env.CALL_END_DELIVERED_DB_URL;
if (!url) {
  console.log("SKIPPED call-end-delivered-db (set CALL_END_DELIVERED_DB_URL — see scripts/call-end-delivered-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "test-internal-secret";
delete process.env.OPENAI_API_KEY;

globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  throw new Error(`test: unexpected network call to ${u}`);
}) as typeof fetch;

type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

/** Resolves to "timeout" when `p` hasn't settled within `ms`. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<"timeout">((r) => (timer = setTimeout(() => r("timeout"), ms)));
  try {
    return await Promise.race([p, t]);
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const route = await import("../../app/api/calls/end/route");
  const ce = await import("../../lib/agent/call-end-alert");
  const { callEndDeps, callEndStateKey, callEndAlertsSettled, forgetCallEndAlertsInFlight, resetCallEndOkMemo } = ce;

  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const rowsOf = <T,>(r: unknown): T[] => (Array.isArray(r) ? (r as T[]) : (r as { rows: T[] }).rows);
  const USER = "00000000-0000-4000-8000-0000000000e1";
  const CALLER = "+15555550101";
  const LINE = "+15555550199";
  const OWNER = "+15555550188";
  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM app_settings`);
  await exec(sql`DELETE FROM users`);
  await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${USER}, 'demo-salon@example.com', 'x', 'user')`);
  await exec(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, owner_whatsapp, primary_language, business)
    VALUES (${USER}, 'x', 'x', ${OWNER}, 'fr', ${JSON.stringify({ identity: { name: "Demo Salon" } })}::jsonb)`);
  await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${USER}, ${LINE})`);

  const sent: AlertArgs[] = [];
  const realDeps = { ...callEndDeps };
  // The real DB state store; only the alert sink is captured.
  const capture = async (a: AlertArgs) => {
    sent.push({ ...a });
    return true;
  };
  const T = Date.parse("2026-12-09T12:00:00Z");
  const STATE = { failingSince: T - 2 * 3_600_000, lastAlertAt: T - 2 * 3_600_000, count: 2, unconfirmedWrites: 1, lastAt: T - 3_600_000 };
  const KEY = callEndStateKey(USER);
  const announce = () =>
    exec(sql`INSERT INTO app_settings (key, value, updated_at) VALUES (${KEY}, ${JSON.stringify(STATE)}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const stateRow = async () => rowsOf<{ value: string }>(await exec(sql`SELECT value FROM app_settings WHERE key = ${KEY}`))[0]?.value ?? null;

  const reset = async () => {
    await exec(sql`DELETE FROM events`);
    await exec(sql`DELETE FROM calls`);
    await exec(sql`DELETE FROM app_settings WHERE key LIKE 'call_end_%' OR key LIKE 'rate_limit:%'`);
    sent.length = 0;
    Object.assign(callEndDeps, realDeps, { alert: capture, now: () => T });
    resetCallEndOkMemo();
  };

  let seq = 0;
  const post = async (over: Record<string, unknown> = {}) => {
    const body = { fromNumber: CALLER, toNumber: LINE, transcript: [], durationSeconds: 30, callId: `room-${++seq}`, ...over };
    const req = new NextRequest("http://localhost/api/calls/end", {
      method: "POST",
      headers: { "x-internal-secret": "test-internal-secret", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const res = await route.POST(req);
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(typeof json.callId, "string", JSON.stringify(json));
    const { callId: _id, ...rest } = json;
    void _id;
    return { status: res.status, body: rest };
  };

  // Baselines: no incident at all.
  await reset();
  const baseEmpty = await post();
  assert.deepEqual(baseEmpty, { status: 200, body: { ok: true, skipped: "empty transcript" } });
  await callEndAlertsSettled();
  assert.equal(sent.length, 0, "2. no incident → no alert");
  const baseTest = await post({ isTest: true });
  assert.deepEqual(baseTest, { status: 200, body: { ok: true, test: true } });
  await callEndAlertsSettled();
  assert.equal(sent.length, 0);
  console.log("ok: 2. no incident → no alert; the baseline answers");

  // 1. Probe: the announced incident recovers.
  await reset();
  await announce();
  assert.ok(await stateRow(), "probe: the state row is there");
  const r1 = await post();
  assert.deepEqual(r1, baseEmpty, "the same answer with an incident to recover");
  await callEndAlertsSettled();
  assert.equal(sent.length, 1, "ONE recovery");
  assert.deepEqual([sent[0].subject, sent[0].severity], ["Call-end delivered again", "info"]);
  assert.match(sent[0].body, new RegExp(`Account ${USER}: .*2 lost since .*with 1 unconfirmed writes`));
  for (const bad of [CALLER, OWNER, "Demo Salon"]) assert.ok(!sent[0].body.includes(bad), `no caller / tenant data (${bad})`);
  assert.equal(await stateRow(), null, "the state row deleted");
  await post();
  await callEndAlertsSettled();
  assert.equal(sent.length, 1, "the next success: nothing");
  console.log("ok: 1. a successful call-end recovers the announced incident: ONE info « delivered again », the row deleted, the same answer");

  // 3. A test session recovers too.
  await reset();
  await announce();
  assert.deepEqual(await post({ isTest: true }), baseTest);
  await callEndAlertsSettled();
  assert.equal(sent.length, 1);
  assert.equal(await stateRow(), null);
  console.log("ok: 3. a test session (its row stored) recovers as well, same answer");

  // 4. A hanging handler: the same answer, not delayed.
  await reset();
  await announce();
  const t0 = Date.now();
  await post();
  const baseMs = Date.now() - t0;
  await callEndAlertsSettled();
  await reset();
  await announce();
  const HANG = () => new Promise<never>(() => {});
  let hung = 0;
  callEndDeps.state = {
    ...callEndDeps.state,
    read: () => {
      hung++;
      return HANG();
    },
  };
  callEndDeps.alert = HANG;
  const budget = Math.max(2_000, baseMs * 5);
  for (const over of [{}, { isTest: true }]) {
    const r = await within(post(over), budget);
    assert.notEqual(r, "timeout", `a hanging handler never delays the answer (< ${budget} ms)`);
    assert.deepEqual(r, "isTest" in over ? baseTest : baseEmpty);
  }
  assert.equal(hung, 2, "the hanging reads were really reached");
  forgetCallEndAlertsInFlight();
  assert.ok(await stateRow(), "nothing recovered while it hangs");
  console.log(`ok: 4. a hanging state read / alert → the same answer, not delayed (baseline ${baseMs} ms)`);

  // 5. A throwing handler (async and sync): the same answer.
  await reset();
  await announce();
  callEndDeps.state = {
    ...callEndDeps.state,
    read: async () => {
      throw new Error("mock failure");
    },
  };
  assert.deepEqual(await post(), baseEmpty, "a throwing state read → the same answer");
  await callEndAlertsSettled();
  resetCallEndOkMemo();
  callEndDeps.now = () => {
    throw new Error("mock SYNC failure");
  };
  assert.deepEqual(await post(), baseEmpty, "a synchronously throwing handler → the same answer");
  await callEndAlertsSettled();
  assert.equal(sent.length, 0);
  console.log("ok: 5. a throwing (async / sync) handler → the same answer");

  Object.assign(callEndDeps, realDeps);
  console.log("ALL CALL-END-DELIVERED DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
