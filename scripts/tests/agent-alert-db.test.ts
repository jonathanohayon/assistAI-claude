// The owner's e-mails about their OWN agent against a THROWAWAY Postgres,
// through the REAL POST /api/calls/end and the real state, target and link
// (lib/connectors/agent-alert-deps.ts). Injected: the clock, the agent's answer
// to the test question and the e-mail supplier.
//   1. one failed call → one e-mail; a day; « works again » once;
//   2. eight calls ending together → one e-mail, one test question;
//   3. tests, the sample agent, a disabled / deleted agent, a reception
//      account, another agent of the account: nothing;
//   4. a refusing, throwing or hanging supplier: calls/end answers the same,
//      nothing is marked as sent;
//   5. the real sender: refused without a supplier key; the real test question
//      shares the account's budget and never writes last_test_*.
// Mock data only (+1555, example.com). Skipped in a plain `npm test`. Run with:
//   bash scripts/agent-alert-db.sh

import assert from "node:assert/strict";

const url = process.env.AGENT_ALERT_DB_URL;
if (!url) {
  console.log("SKIPPED agent-alert-db (set AGENT_ALERT_DB_URL — see scripts/agent-alert-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
process.env.DATABASE_URL = url;
Object.assign(process.env, {
  INTERNAL_SECRET: "test-internal-secret",
  SECRETS_KEY: Buffer.alloc(32, 5).toString("base64"),
  SECRETS_KEY_ID: "mock5",
  EMAIL_FROM_VOX: "Vox Tamara <vox@example.com>",
});
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: unexpected network call to ${input instanceof Request ? input.url : String(input)}`);
}) as typeof fetch;

const VOX = "00000000-0000-4000-8000-0000000a1e01";
const RECEPTION = "00000000-0000-4000-8000-0000000a1e02";
const DAY = 24 * 3_600_000;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { POST } = await import("../../app/api/calls/end/route");
  const { agentAlertDeps, agentAlertsSettled, agentAlertStateKey } = await import("../../lib/connectors/agent-alert-deps");
  const { signConnectorRoute, connectorRouteKey } = await import("../../lib/connectors/route-token");
  const { AGENT_REACH_LIMIT } = await import("../../lib/connectors/agent-reach-policy");
  const { consumeRateLimit } = await import("../../lib/rate-limit-db");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const { SAMPLE_AGENT_URL } = await import("../../lib/sample-agent");
  type Mail = Parameters<typeof agentAlertDeps.send>[0];
  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];
  };
  const key = connectorRouteKey();
  assert.ok(key);

  await rows(sql`INSERT INTO users (id, email, password_hash, display_name, site, locale, time_zone)
    VALUES (${VOX}, 'vox-owner@example.com', 'x', 'Mock', 'vox', 'en', 'America/New_York'),
           (${RECEPTION}, 'reception-owner@example.com', 'x', 'Mock', 'reception', 'fr', NULL)`);
  await rows(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language)
    VALUES (${VOX}, 'Mock.', 'Hello.', 'Mock', 'marin', 'en'), (${RECEPTION}, 'Mock.', 'Hello.', 'Mock', 'marin', 'fr')`);
  const agent = async (over: { userId?: string; url?: string; enabled?: boolean; deleted?: boolean } = {}) => {
    const [r] = await rows<{ id: string }>(sql`INSERT INTO connectors (user_id, name, url, mode, secret, enabled, deleted_at)
      VALUES (${over.userId ?? VOX}, 'Mock Bot', ${over.url ?? "https://bot.example.com/hook?mock=private"}, 'voice', ${sealSecret("mock-connector-secret")},
              ${over.enabled ?? true}, ${over.deleted ? sql`now()` : null}) RETURNING id`);
    return r.id;
  };

  const LIVE = { ...agentAlertDeps };
  let clock = Date.parse("2026-12-23T12:05:00Z");
  let mails: Mail[] = [];
  let probes = 0;
  const reset = () => {
    mails = [];
    probes = 0;
    agentAlertDeps.now = () => clock;
    agentAlertDeps.probe = async () => {
      probes++;
      await new Promise((r) => setTimeout(r, 20));
      return { cause: "unreachable" };
    };
    agentAlertDeps.send = async (m) => {
      await new Promise((r) => setTimeout(r, 20));
      mails.push(m);
      return true;
    };
  };
  let n = 0;
  const post = async (connectorId: string, reached: boolean, over: Record<string, unknown> = {}, userId = VOX) => {
    const res = await POST(new NextRequest("http://localhost/api/calls/end", {
      method: "POST",
      headers: { "x-internal-secret": "test-internal-secret", "content-type": "application/json" },
      body: JSON.stringify({
        fromNumber: "+15550000399", userId, transcript: [], durationSeconds: 30, callId: `mock-room-${++n}`,
        connectorRoute: signConnectorRoute({ accountId: userId, connectorId }, key), clientAgentReached: reached, ...over,
      }),
    }));
    const json = (await res.json()) as Record<string, unknown>;
    assert.equal(typeof json.callId, "string");
    delete json.callId;
    return { status: res.status, json };
  };
  const end = async (...a: Parameters<typeof post>) => {
    const r = await post(...a);
    await agentAlertsSettled();
    return r;
  };
  const stateOf = async (id: string) => {
    const [r] = await rows<{ value: string }>(sql`SELECT value FROM app_settings WHERE key = ${agentAlertStateKey(id)}`);
    return r ? (JSON.parse(r.value) as Record<string, unknown>) : null;
  };
  const kinds = () => mails.map((m) => m.kind);

  // ── 1. The day, the recovery ───────────────────────────────────────────
  reset();
  const A = await agent();
  await end(A, true);
  assert.deepEqual([kinds(), await stateOf(A)], [[], null], "an agent that answers: no row, no e-mail");
  const NORMAL = await end(A, false);
  assert.deepEqual([kinds(), probes], [["stopped"], 1]);
  assert.equal(mails[0].kind === "stopped" && mails[0].cause, "unreachable");
  assert.deepEqual([mails[0].target.email, mails[0].target.name, mails[0].target.timeZone], ["vox-owner@example.com", "Mock Bot", "America/New_York"]);
  clock += DAY - 1000;
  await end(A, false);
  assert.deepEqual([kinds(), probes], [["stopped"], 1], "the same day: nothing more");
  clock += 1000;
  await end(A, false);
  assert.deepEqual([kinds(), probes], [["stopped", "stopped"], 2], "the next day, still down: one more");
  await end(A, true);
  await end(A, true);
  assert.deepEqual(kinds(), ["stopped", "stopped", "recovered"]);
  const events = await rows<{ event: string; metadata: unknown }>(sql`SELECT event, metadata FROM events WHERE event LIKE 'agent_alert_email_%' ORDER BY created_at`);
  assert.deepEqual(events.map((e) => e.event), Array(3).fill("agent_alert_email_sent"));
  assert.doesNotMatch(JSON.stringify(events), /example\.com|private|\+1555/, "no address nor number in the events");
  console.log("ok: 1. one e-mail a day, « works again » once");

  // ── 2. Calls ending together ───────────────────────────────────────────
  reset();
  const B = await agent();
  await Promise.all(Array.from({ length: 8 }, () => post(B, false)));
  await agentAlertsSettled();
  assert.deepEqual([kinds(), probes], [["stopped"], 1], "eight failed calls together: one e-mail, one question");
  assert.equal((await stateOf(B))?.failures, 8, "none lost");
  await Promise.all(Array.from({ length: 8 }, () => post(B, true)));
  await agentAlertsSettled();
  assert.deepEqual(kinds(), ["stopped", "recovered"]);
  console.log("ok: 2. eight calls ending together: one e-mail each way");

  // ── 3. Nothing for ─────────────────────────────────────────────────────
  reset();
  const C = await agent();
  await end(C, false, { isTest: true });
  assert.deepEqual([kinds(), probes, await stateOf(C)], [[], 0, null], "a test session");
  await end(C, false, { connectorRoute: undefined });
  assert.deepEqual([kinds(), probes], [[], 0], "a call that is not this agent's");
  for (const [label, id, user] of [
    ["sample", await agent({ url: SAMPLE_AGENT_URL }), VOX],
    ["disabled", await agent({ enabled: false }), VOX],
    ["deleted", await agent({ deleted: true }), VOX],
    ["reception account", await agent({ userId: RECEPTION }), RECEPTION],
  ] as const) {
    await end(id, false, {}, user);
    await end(id, false, {}, user);
    assert.deepEqual([kinds(), probes, await stateOf(id)], [[], 0, null], label);
  }
  const D = await agent();
  await end(C, false);
  await end(D, true);
  assert.deepEqual(kinds(), ["stopped"], "one agent answering says nothing of another");
  // A test that passes is not « works again ».
  await end(C, true, { isTest: true });
  assert.deepEqual(kinds(), ["stopped"]);
  console.log("ok: 3. tests, the sample, disabled, deleted, reception: nothing");

  // ── 4. The supplier fails ──────────────────────────────────────────────
  for (const [label, send] of [
    ["refuses", async () => false],
    ["rejects", async () => Promise.reject(new Error("mock supplier down"))],
    ["throws", () => { throw new Error("mock sync"); }],
  ] as const) {
    reset();
    const id = await agent();
    const good = agentAlertDeps.send;
    agentAlertDeps.send = send as typeof good;
    assert.deepEqual(await end(id, false), NORMAL, `${label}: the same answer`);
    const s = await stateOf(id);
    assert.deepEqual([s?.stoppedSentAt, s?.announced, s?.lease], [null, false, null], `${label}: not marked as sent`);
    agentAlertDeps.send = good;
    await end(id, true);
    assert.deepEqual(kinds(), [], `${label}: no « works again »`);
  }
  {
    reset();
    const id = await agent();
    let free = () => {};
    agentAlertDeps.send = () => new Promise((r) => { free = () => r(false); });
    assert.deepEqual(await post(id, false), NORMAL, "a hanging supplier does not hold calls/end");
    assert.deepEqual(await post(id, false), NORMAL);
    while (!(await stateOf(id))?.probeCause) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    free();
    await agentAlertsSettled();
    const live = agentAlertDeps.mutate;
    agentAlertDeps.mutate = () => Promise.reject(new Error("mock db down"));
    assert.deepEqual(await end(id, false), NORMAL, "nor does a state that cannot be written");
    agentAlertDeps.mutate = live;
  }
  console.log("ok: 4. a failing supplier: calls/end unchanged, nothing marked as sent");

  // ── 5. The real effects ────────────────────────────────────────────────
  reset();
  const E = await agent();
  agentAlertDeps.send = LIVE.send;
  await end(E, false);
  assert.equal((await stateOf(E))?.stoppedSentAt, null, "no supplier key: the console fallback is not « sent »");
  const target = await LIVE.loadTarget(VOX, E);
  assert.ok(target);
  assert.equal(await LIVE.loadTarget(RECEPTION, E), null, "another account's agent is never read");
  assert.doesNotMatch(JSON.stringify(target), /mock-connector-secret|enc:|v1\./, "the secret never leaves the reader");
  assert.equal((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM connectors WHERE last_test_at IS NOT NULL`))[0].n, 0);
  if (target) {
    // A private address is refused before any connection (the SSRF check of the « Tester » button).
    assert.deepEqual(await LIVE.probe({ ...target, url: "https://127.0.0.1/hook" }), { cause: "unreachable" });
    while ((await consumeRateLimit({ ...AGENT_REACH_LIMIT, accountId: VOX })).ok);
    assert.equal(await LIVE.probe(target), null, "the account's test budget is used up: no question");
  }
  assert.equal((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM connectors WHERE last_test_at IS NOT NULL`))[0].n, 0, "never shown as the owner's own test");
  console.log("ok: 5. the real sender, reader and test question");

  await rows(sql`DELETE FROM users WHERE id IN (${VOX}, ${RECEPTION})`);
  console.log("ALL AGENT ALERT DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
