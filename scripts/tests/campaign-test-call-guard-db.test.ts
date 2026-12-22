// POST /api/dashboard/campaigns/[id]/test-call marks its test contact 'failed'
// when the dial throws. That write is GUARDED: it only lands while the contact
// is still in the state this route left it in ('calling', as inserted). A dial
// can throw AFTER the call really went out (the SIP leg answered, the reply to
// us was lost or timed out); the call's result may then have been recorded
// before the catch runs, and it must not be overwritten with 'failed'.
// The REAL test-call route and the REAL result route run against a THROWAWAY
// Postgres. Only the session, the plan grid and the dial are test doubles
// (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs); the dial double runs
// the test's own step (globalThis.__campgateDialHook) in place of the call.
//
// Cases (every case seeds its own data and runs even after a red one):
//   1  control: the dial succeeds: the test contact stays 'calling', 200
//   2  presence: the dial throws and nothing else happened: 'failed', 502 with
//      the fixed code only
//   3  the dial throws after the call's result ('connected') was recorded:
//      the contact stays 'completed'
//   4  the dial throws after the release pass ended the contact some other way
//      (provoked: 'no_answer'): it is not moved
//   5  no network attempt during the suite
// Before the guard: 3 and 4 are RED; 1, 2 and 5 are GREEN.
//
// Run with:  bash scripts/campaign-test-call-guard-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CAMPAIGN_TEST_CALL_GUARD_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-test-call-guard-db (run bash scripts/campaign-test-call-guard-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)|OPENAI|REALTIME_API_KEY/i.test(k))) {
  throw new Error("refusing to run with LiveKit/Twilio/OpenAI env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-test-call-guard-db.sh");

// Network blocked BEFORE any app or driver import.
const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;

process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
delete process.env.CAMPAIGN_DISPATCH;
delete process.env.CAMPAIGN_CAPTURE;

type DialOpts = { campaignId: string; contactId: string; roomName: string; phoneNumber: string };
type G = {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Array<Record<string, unknown>>;
  __campgateLiftForceOff?: boolean;
  __campgateDialHook?: (opts: DialOpts) => Promise<void>;
};
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT = id(0xe1);
const C = id(0xe2);
const B = "http://localhost";
const OWN_NUMBER = "+15550107001";
const TEST_NUMBER = "+15550107099";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { hashCallId } = await import("../../lib/calls/core");
  const { setAnalysisRuntimeForTests } = await import("../../lib/campaigns/analysis-runtime");
  const { DialOutcomeUnknownError } = await import("../../lib/campaigns/dial-outcome");
  const testCall = await import("../../app/api/dashboard/campaigns/[id]/test-call/route");
  const result = await import("../../app/api/agent/campaign-result/route");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
  // The result route schedules the post-call analysis: recorded, never run.
  setAnalysisRuntimeForTests({
    enabled: () => true,
    llm: async () => {
      throw new Error("test: the analysis LLM must never run");
    },
    schedule: () => {},
  });

  /** One tenant with a number and a plan that has campaigns, one draft campaign, no contact. */
  async function seed() {
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`DELETE FROM app_settings`);
    await db.execute(sql`DELETE FROM users`); // cascades to campaigns, contacts, calls, numbers
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${TENANT}, 'tenant@example.test', 'x', 'user', 'premium', true)`);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number, created_at) VALUES (${TENANT}, ${OWN_NUMBER}, now())`);
    const grid = JSON.stringify({ premium: { outbound_campaigns: true } });
    await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('plan_features', ${grid})`);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number) VALUES (${C}, ${TENANT}, 'Mock Test Call Campaign', 'draft', '')`);
    g.__campgateDials = [];
    g.__campgateLiftForceOff = true;
    g.__campgateSession = { user: { id: TENANT, email: "tenant@example.test" } };
    delete g.__campgateDialHook;
  }

  /** The dashboard's POST: one immediate test call. */
  const placeTestCall = async () => {
    const res = await testCall.POST(
      new NextRequest(`${B}/api/dashboard/campaigns/${C}/test-call`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phoneNumber: TEST_NUMBER }),
      }),
      { params: Promise.resolve({ id: C }) },
    );
    return { status: res.status, text: await res.text() };
  };
  /** The worker's POST of that call's result (x-call-id = the hash of the call's room). */
  const postResult = async (o: DialOpts, outcome: string) => {
    const res = await result.POST(
      new NextRequest(`${B}/api/agent/campaign-result`, {
        method: "POST",
        headers: { "x-internal-secret": "mock-internal-secret", "content-type": "application/json", "x-call-id": hashCallId(o.roomName) },
        body: JSON.stringify({ campaignId: o.campaignId, contactId: o.contactId, outcome, transcript: [], durationSeconds: 12 }),
      }),
    );
    assert.equal(res.status, 200, "presence: the result was accepted");
  };
  const contacts = async () =>
    (await rows(sql`SELECT status, attempts, vars->>'__test' AS test FROM campaign_contacts WHERE campaign_id = ${C} ORDER BY created_at`)).map((r) => ({
      status: String(r.status),
      attempts: Number(r.attempts),
      test: String(r.test),
    }));
  const DIAL_FAILED = '{"error":"dial_failed"}';

  const failures: string[] = [];
  let passed = 0;
  const test = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      passed++;
      console.log(`  ok   ${name}`);
    } catch (e) {
      failures.push(name);
      console.log(`  RED  ${name}`);
      console.log(`       ${e instanceof Error ? e.message.split("\n").join("\n       ") : String(e)}`);
    } finally {
      delete g.__campgateDialHook;
    }
  };

  await test("1 control: the dial succeeds: the test contact stays 'calling', 200", async () => {
    await seed();
    const r = await placeTestCall();
    assert.equal(r.status, 200, r.text);
    assert.equal(g.__campgateDials!.length, 1, "one dial handed to the (mock) dial module");
    assert.deepEqual(await contacts(), [{ status: "calling", attempts: 1, test: "true" }]);
  });

  await test("2 presence: the dial throws, nothing else happened: the test contact is 'failed', 502 with the code only", async () => {
    await seed();
    g.__campgateDialHook = async () => {
      throw new Error("mock dial failure");
    };
    const r = await placeTestCall();
    assert.deepEqual(r, { status: 502, text: DIAL_FAILED });
    assert.deepEqual(await contacts(), [{ status: "failed", attempts: 1, test: "true" }]);
  });

  await test("3 the dial throws after the call's result was recorded: the contact keeps its result ('completed')", async () => {
    await seed();
    g.__campgateDialHook = async (o) => {
      // The call went out and ended; its result reached us before the dial's
      // own reply failed.
      await postResult(o, "connected");
      throw new Error("mock dial reply lost");
    };
    const r = await placeTestCall();
    assert.deepEqual(r, { status: 502, text: DIAL_FAILED }, "the response is unchanged");
    assert.deepEqual(await contacts(), [{ status: "completed", attempts: 1, test: "true" }], "the recorded result is not overwritten with 'failed'");
    const calls = await rows(sql`SELECT outcome FROM campaign_calls WHERE campaign_id = ${C}`);
    assert.deepEqual(calls.map((c) => String(c.outcome)), ["connected"], "presence: the result's call row is there");
  });

  await test("4 the dial throws after the contact was ended some other way (provoked: 'no_answer'): it is not moved", async () => {
    await seed();
    g.__campgateDialHook = async (o) => {
      await db.execute(sql`UPDATE campaign_contacts SET status = 'no_answer' WHERE id = ${o.contactId}`);
      throw new Error("mock dial reply lost");
    };
    const r = await placeTestCall();
    assert.deepEqual(r, { status: 502, text: DIAL_FAILED });
    assert.deepEqual(await contacts(), [{ status: "no_answer", attempts: 1, test: "true" }]);
  });

  await test("5 the dial's outcome is unknown (timeout, the phone may be ringing): the contact stays 'calling', then takes its real result", async () => {
    await seed();
    let dialled: DialOpts | undefined;
    g.__campgateDialHook = async (o) => {
      dialled = o;
      throw new DialOutcomeUnknownError(new Error("mock timeout"));
    };
    const r = await placeTestCall();
    assert.deepEqual(r, { status: 502, text: DIAL_FAILED }, "the response is unchanged");
    assert.deepEqual(await contacts(), [{ status: "calling", attempts: 1, test: "true" }], "not marked 'failed': the call may exist");
    await postResult(dialled!, "connected");
    assert.deepEqual(await contacts(), [{ status: "completed", attempts: 1, test: "true" }], "the real result is applied");
  });

  await test("6 no network attempt during the suite (sensor proven)", async () => {
    assert.deepEqual(network, [], "no network attempt during the suite");
    await assert.rejects(() => fetch("http://127.0.0.1:9/mock-presence-control"), /no network/);
    assert.deepEqual(network, ["http://127.0.0.1:9/mock-presence-control"]);
  });

  console.log(`campaign-test-call-guard-db: ${passed} passed, ${failures.length} failed (of 6 cases)`);
  if (failures.length) {
    console.log(`RED: ${failures.map((f) => f.split(" ")[0]).join(", ")}`);
    process.exit(1);
  }
  console.log("ALL CAMPAIGN TEST CALL GUARD DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
