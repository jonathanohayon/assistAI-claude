// POST /api/agent/campaign-result and the campaign's COMPLETION: the route
// completes a campaign by the SAME rule as the release pass
// (lib/campaigns/release.ts finishedCampaignSql, one shared fragment): the
// campaign is running, has at least one contact that is not a test call, and
// no contact at all is queued, claimed or calling. A campaign holding only
// test calls is not completed by a test call's result: leads imported next
// are dialled.
// Through the REAL route handler and the REAL dispatcher against a THROWAWAY
// Postgres; only the session and the dial are test doubles.
//
// Cases (every case seeds its own data and runs even after a red one):
//   1  a campaign with only test calls: a test call's result leaves it
//      running; a lead imported next is dialled and its result completes it
//   2  control: real contacts, the last result completes the campaign, not
//      an earlier one
//   3  a test call still in progress keeps the campaign open after the last
//      real contact's result; the test call's own result then completes it
//   4  control: a paused campaign is not completed by a result
//   5  no network attempt during the suite, the dial module never reached
// Before the rule: 1 is RED; 2, 3, 4 and 5 are GREEN.
//
// Run with:  bash scripts/campaign-result-completion-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CAMPAIGN_RESULT_COMPLETION_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-result-completion-db (run bash scripts/campaign-result-completion-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)|OPENAI|REALTIME_API_KEY/i.test(k))) {
  throw new Error("refusing to run with LiveKit/Twilio/OpenAI env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-result-completion-db.sh");

// Network blocked BEFORE any app or driver import: every attempt is recorded
// and throws; the run fails if one was made (checked at the end, with a
// presence control of this very sensor).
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

type G = { __campgateDials?: Array<Record<string, unknown>> };
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT = id(0xb3);
const C = id(0xc3);
const K = (n: number) => id(0xf00 + n);
const B = "http://localhost";
const SECRET = "mock-internal-secret";
const TRANSCRIPT = [
  { role: "assistant", text: "Hello, mock call." },
  { role: "user", text: "Mock prospect line, please call me back." },
];
const SCHEMA = [{ key: "budget", label: "Budget", type: "number", required: true }];
const OK_BODY = '{"ok":true}';

interface RetryRules {
  maxAttempts: number;
  retryOn: string[];
  backoffMinutes: number;
}
const NO_RETRY: RetryRules = { maxAttempts: 1, retryOn: [], backoffMinutes: 60 };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { hashCallId } = await import("../../lib/calls/core");
  const { setAnalysisRuntimeForTests } = await import("../../lib/campaigns/analysis-runtime");
  const { setCaptureRuntimeForTests } = await import("../../lib/campaigns/capture-runtime");
  const { POST } = await import("../../app/api/agent/campaign-result/route");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
  /** md5 of one table's full content. */
  const md5 = async (table: string) =>
    String((await rows(sql.raw(`select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h from "${table}" x`)))[0].h);
  /** md5 of every public table: the whole database, to prove "nothing changed". */
  const allTables = async () => {
    const names = (await rows(sql`select tablename from pg_tables where schemaname = 'public' order by 1`)).map((r) => String(r.tablename));
    const out: Record<string, string> = {};
    for (const n of names) out[n] = await md5(n);
    return out;
  };
  const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);

  // What the route schedules after the response (next/server after()): the
  // tasks are recorded, never run, so no LLM is ever called.
  const analysisTasks: Array<() => Promise<unknown>> = [];
  const captureTasks: Array<() => Promise<unknown>> = [];
  setAnalysisRuntimeForTests({
    enabled: () => true,
    llm: async () => {
      throw new Error("test: the analysis LLM must never run");
    },
    schedule: (t) => {
      analysisTasks.push(t);
    },
  });
  setCaptureRuntimeForTests({
    llm: async () => {
      throw new Error("test: the capture LLM must never run");
    },
    schedule: (t) => {
      captureTasks.push(t);
    },
  });

  const FAIL_TRIGGER = "mock_fail_contact_update";
  const dropFailTrigger = async () => {
    await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${FAIL_TRIGGER} ON campaign_contacts`));
    await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${FAIL_TRIGGER}()`));
  };

  /** One tenant, one running campaign (open 24/7 UTC), `contacts` queued contacts. */
  async function seed(contacts: number, retry: RetryRules = NO_RETRY) {
    await dropFailTrigger();
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`DELETE FROM app_settings`);
    await db.execute(sql`DELETE FROM users`); // cascades to campaigns, contacts, calls
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${TENANT}, 'tenant@example.test', 'x', 'user', 'global', true)`);
    const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, concurrency, call_window, retry_rules, extraction_schema) VALUES
      (${C}, ${TENANT}, 'Mock Completion Campaign', 'running', 10, ${open}::jsonb, ${JSON.stringify(retry)}::jsonb, ${JSON.stringify(SCHEMA)}::jsonb)`);
    for (let i = 1; i <= contacts; i++) {
      await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name) VALUES
        (${K(i)}, ${C}, ${TENANT}, ${`+1555010${String(9000 + i)}`}, ${`Mock Contact ${i}`})`);
    }
    g.__campgateDials = [];
    analysisTasks.length = 0;
    captureTasks.length = 0;
    delete process.env.CAMPAIGN_CAPTURE;
  }

  /**
   * The REAL dispatcher, switched on, with an injected dialer: claims the due
   * contacts, "dials" them (recorded, nothing leaves the process) and marks
   * them 'calling'. Returns the room of each contact it dialled.
   */
  const dispatch = async (): Promise<Map<string, string>> => {
    const rooms = new Map<string, string>();
    await dispatchDueJobs(10, "cron", {
      env: { CAMPAIGN_DISPATCH: "on" },
      dial: (async (o: { roomName: string; contactId: string }) => {
        rooms.set(o.contactId, o.roomName);
        return { roomName: o.roomName, participantId: "PA_mock" };
      }) as never,
      salesTrialGate: async () => null,
      expiredGate: async () => false,
    });
    return rooms;
  };
  /** Dispatches and returns the worker's call id (x-call-id) of that contact's call. */
  const dialOne = async (contactId: string): Promise<{ room: string; callId: string }> => {
    const room = (await dispatch()).get(contactId);
    assert.ok(room, `the dispatcher dialled contact ${contactId}`);
    return { room, callId: hashCallId(room) };
  };

  interface PostOpts {
    outcome?: string;
    callId?: string | null;
    transcript?: unknown;
    seconds?: number;
    secret?: string;
  }
  /** The worker's POST (src/post-call.ts postCampaignResult): same body and headers on every retry. */
  const post = async (contactId: string, o: PostOpts = {}) => {
    const headers: Record<string, string> = { "x-internal-secret": o.secret ?? SECRET, "content-type": "application/json" };
    if (o.callId) headers["x-call-id"] = o.callId;
    const outcome = o.outcome ?? "connected";
    const res = await POST(
      new NextRequest(`${B}/api/agent/campaign-result`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          campaignId: C,
          contactId,
          outcome,
          transcript: o.transcript ?? (outcome === "connected" ? TRANSCRIPT : []),
          durationSeconds: o.seconds ?? 42,
        }),
      }),
    );
    const text = await res.text();
    return { status: res.status, text };
  };
  const okOf = (r: { status: number; text: string }) => r.status === 200 && (JSON.parse(r.text) as { ok?: unknown }).ok === true;

  const contact = async (contactId: string) => {
    const [r] = await rows(sql`SELECT status, attempts, call_state, claimed_at IS NULL AS unclaimed,
        coalesce(next_attempt_at > now(), false) AS waits
      FROM campaign_contacts WHERE id = ${contactId}`);
    return {
      status: String(r.status),
      attempts: Number(r.attempts),
      call_state: String(r.call_state),
      unclaimed: r.unclaimed === true,
      waits: r.waits === true,
    };
  };
  const calls = async (contactId: string) =>
    (await rows(sql`SELECT outcome, duration_seconds, worker_call_id, phone_number FROM campaign_calls
      WHERE contact_id = ${contactId} ORDER BY worker_call_id NULLS LAST, duration_seconds`)).map((r) => ({
      outcome: String(r.outcome),
      duration_seconds: Number(r.duration_seconds),
      worker_call_id: r.worker_call_id === null ? null : String(r.worker_call_id),
      phone_number: String(r.phone_number),
    }));
  const campaign = async () => {
    const [r] = await rows(sql`SELECT status, completed_at IS NOT NULL AS done FROM campaigns WHERE id = ${C}`);
    return { status: String(r.status), done: r.done === true };
  };
  const doneEvents = async () =>
    Number((await rows(sql`SELECT count(*)::int AS n FROM events WHERE event = 'campaign_call_done'`))[0].n);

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
      await dropFailTrigger();
    }
  };



  const T = (n: number) => id(0xf80 + n);
  /** The test contact as POST /api/dashboard/campaigns/[id]/test-call writes it. */
  const testContact = async (n: number) => {
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name, vars, status, attempts) VALUES
      (${T(n)}, ${C}, ${TENANT}, ${`+1555010${String(9900 + n)}`}, 'Test', '{"__test":"true"}'::jsonb, 'calling', 1)`);
    // dialOneNow's room (lib/campaigns/dispatch.ts): a timestamp, not the attempt.
    return hashCallId(`campaign__${C}__${T(n)}__test${1700000000000 + n}`);
  };

  // ── 1. Only test calls ───────────────────────────────────────────────────
  await test("1 only test calls: a test call's result leaves the campaign running; a lead imported next is dialled and completes it", async () => {
    await seed(0);
    const testCallId = await testContact(1);
    assert.deepEqual(await post(T(1), { callId: testCallId, outcome: "connected", seconds: 15 }), { status: 200, text: OK_BODY });
    assert.equal((await contact(T(1))).status, "completed", "presence: the test call's result was applied");
    assert.deepEqual(await campaign(), { status: "running", done: false }, "a campaign holding only test calls is not completed");

    // A lead imported afterwards (POST .../contacts writes a 'queued' row).
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name) VALUES
      (${K(1)}, ${C}, ${TENANT}, '+15550109001', 'Mock Contact 1')`);
    const { callId } = await dialOne(K(1));
    assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 40 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await campaign(), { status: "completed", done: true }, "the real contact's result completes the campaign");
  });

  // ── 2. Control: real contacts ────────────────────────────────────────────
  await test("2 control: real contacts: the last result completes the campaign, not an earlier one", async () => {
    await seed(2);
    const rooms = await dispatch();
    assert.deepEqual(await post(K(1), { callId: hashCallId(rooms.get(K(1))!), outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await campaign(), { status: "running", done: false }, "one contact still calling");
    assert.deepEqual(await post(K(2), { callId: hashCallId(rooms.get(K(2))!), outcome: "connected", seconds: 33 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await campaign(), { status: "completed", done: true });
  });

  // ── 3. A test call in progress ───────────────────────────────────────────
  await test("3 a test call still in progress keeps the campaign open; its own result then completes it (a real contact exists)", async () => {
    await seed(1);
    const { callId } = await dialOne(K(1));
    const testCallId = await testContact(1);
    assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 21 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await campaign(), { status: "running", done: false }, "the test call is still 'calling'");
    assert.deepEqual(await post(T(1), { callId: testCallId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await campaign(), { status: "completed", done: true });
  });

  // ── 4. Control: a paused campaign ────────────────────────────────────────
  await test("4 control: a paused campaign is not completed by its last result", async () => {
    await seed(1);
    const { callId } = await dialOne(K(1));
    await db.execute(sql`UPDATE campaigns SET status = 'paused' WHERE id = ${C}`);
    assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 21 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await campaign(), { status: "paused", done: false });
  });

  // ── 5. Nothing left the process ──────────────────────────────────────────
  await test("5 no network attempt during the suite (sensor proven), the dial module never reached", async () => {
    assert.deepEqual(network, [], "no network attempt during the suite");
    await assert.rejects(() => fetch("http://127.0.0.1:9/mock-presence-control"), /no network/, "presence: the network sensor refuses a request");
    assert.deepEqual(network, ["http://127.0.0.1:9/mock-presence-control"], "presence: the network sensor records a request");
    assert.equal(g.__campgateDials!.length, 0, "the dial module was never reached");
  });

  console.log(`campaign-result-completion-db: ${passed} passed, ${failures.length} failed (of 5 cases)`);
  if (failures.length) {
    console.log(`RED: ${failures.map((f) => f.split(" ")[0]).join(", ")}`);
    process.exit(1);
  }
  console.log("ALL CAMPAIGN RESULT COMPLETION DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
