// POST /api/agent/campaign-result takes the result of one call ONCE, through
// the REAL route handler and the REAL dispatcher against a THROWAWAY Postgres.
// The worker retries this POST after a timeout or a 5xx (same body, same
// x-call-id); the same result must not be written, scheduled, counted or
// applied twice. Only the session and the dial are test doubles
// (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs); the dispatcher also
// gets an injected dialer that records the room name, so every x-call-id is
// the worker's own: the hash of the room the dispatcher really built
// (lib/calls/core.ts hashCallId = the worker's callIdFromRoomName).
//
// Cases (every case seeds its own data and runs even after a red one):
//   1  presence control: a first result writes its row, ends the contact,
//      schedules once, logs once and completes the campaign (last contact)
//   2  the same result twice, one after the other: one row, nothing changes
//   3  the same result several times at the same instant: one row
//   4a a retry rule: attempt 1 re-queues, the real attempt 2 is recorded
//      (two rows) and the final status is right
//   4b a late repeat of attempt 1 while attempt 2 is in flight changes
//      nothing, and attempt 2's own result is still recorded
//   5  no x-call-id: no identity, every POST is recorded (as before)
//   6  a first result is always RECORDED whatever the contact's status (it
//      moves the contact only while it is 'calling': the late-result rule,
//      campaign-result-late-db), and a call id is scoped to its contact
//   7  a repeat arriving after the campaign was relaunched changes nothing
//   8  capture on: a repeat schedules no second capture and no second analysis
//   9  a first POST that fails half-way leaves nothing behind; its retry is
//      recorded once
//   10 no network attempt during the suite, the dial module never reached
// Before the fix: 2, 3, 4b, 7, 8 and 9 are RED; 1, 4a, 5, 6 and 10 are GREEN
// (the controls: what a first result does must not change).
//
// Run with:  bash scripts/campaign-result-repeat-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CAMPAIGN_RESULT_REPEAT_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-result-repeat-db (run bash scripts/campaign-result-repeat-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)|OPENAI|REALTIME_API_KEY/i.test(k))) {
  throw new Error("refusing to run with LiveKit/Twilio/OpenAI env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-result-repeat-db.sh");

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
const TENANT = id(0xb1);
const C = id(0xc1);
const K = (n: number) => id(0xd00 + n);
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
      (${C}, ${TENANT}, 'Mock Repeat Campaign', 'running', 10, ${open}::jsonb, ${JSON.stringify(retry)}::jsonb, ${JSON.stringify(SCHEMA)}::jsonb)`);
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

  // ── 1. Presence control ──────────────────────────────────────────────────
  await test("1 presence: a first result writes its row, ends the contact, schedules once, logs once, completes the campaign", async () => {
    await seed(1);
    const { room, callId } = await dialOne(K(1));
    assert.equal(room, `campaign__${C}__${K(1)}__1`, "the dispatcher's room name carries the attempt");
    assert.deepEqual(await contact(K(1)), { status: "calling", attempts: 1, call_state: "dialing", unclaimed: false, waits: false });

    // Auth unchanged: a wrong secret is refused and writes nothing.
    const refused = await post(K(1), { callId, secret: "mock-wrong-secret" });
    assert.equal(refused.status, 401);
    assert.equal((await calls(K(1))).length, 0, "a refused POST writes no row");

    const first = await post(K(1), { callId, outcome: "connected", seconds: 42 });
    assert.deepEqual(first, { status: 200, text: OK_BODY }, "the first POST's response is unchanged");
    assert.deepEqual(await calls(K(1)), [{ outcome: "connected", duration_seconds: 42, worker_call_id: callId, phone_number: "+15550109001" }]);
    assert.deepEqual(await contact(K(1)), { status: "completed", attempts: 1, call_state: "ended", unclaimed: true, waits: false });
    assert.deepEqual(await campaign(), { status: "completed", done: true }, "the last contact's result completes the campaign");
    assert.equal(await doneEvents(), 1, "one campaign_call_done event");
    assert.equal(analysisTasks.length, 1, "the analysis is scheduled once");
    assert.equal(captureTasks.length, 0, "capture is off: nothing scheduled");
  });

  // ── 2. The same result twice, one after the other ────────────────────────
  await test("2 the same result twice in sequence: one call row, the whole database as after the first POST", async () => {
    await seed(2);
    const rooms = await dispatch();
    const callId = hashCallId(rooms.get(K(1))!);
    assert.equal(rooms.size, 2, "both contacts dialled");

    assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 42 }), { status: 200, text: OK_BODY });
    assert.equal((await calls(K(1))).length, 1, "presence: the first POST wrote its row");
    const before = await allTables();
    const scheduled = analysisTasks.length;
    assert.equal(scheduled, 1, "presence: the first POST scheduled the analysis");

    const again = await post(K(1), { callId, outcome: "connected", seconds: 42 });
    assert.ok(okOf(again), `the repeat answers success, so the worker stops retrying (${again.status} ${again.text})`);
    assert.equal((await calls(K(1))).length, 1, "the repeat writes no second campaign_calls row");
    assert.deepEqual(changed(before, await allTables()), [], "the repeat changes no table (no row, no status, no event)");
    assert.equal(analysisTasks.length, scheduled, "the repeat schedules no second analysis");
    assert.deepEqual(await contact(K(1)), { status: "completed", attempts: 1, call_state: "ended", unclaimed: true, waits: false });
    assert.equal((await contact(K(2))).status, "calling", "the other contact's call is untouched");
    assert.deepEqual(await campaign(), { status: "running", done: false });
  });

  // ── 3. The same result several times at the same instant ─────────────────
  await test("3 the same result four times at once (5 rounds): one row, one event, one schedule each round", async () => {
    for (let round = 1; round <= 5; round++) {
      await seed(1);
      const { callId } = await dialOne(K(1));
      const all = await Promise.all([1, 2, 3, 4].map(() => post(K(1), { callId, outcome: "connected", seconds: 30 })));
      assert.ok(all.every(okOf), `round ${round}: every POST answers success (${all.map((r) => r.status).join(",")})`);
      const written = await calls(K(1));
      assert.equal(written.length, 1, `round ${round}: one campaign_calls row for one call, not ${written.length}`);
      assert.equal(await doneEvents(), 1, `round ${round}: one campaign_call_done event`);
      assert.equal(analysisTasks.length, 1, `round ${round}: the analysis is scheduled once`);
      assert.deepEqual(await contact(K(1)), { status: "completed", attempts: 1, call_state: "ended", unclaimed: true, waits: false });
      assert.deepEqual(await campaign(), { status: "completed", done: true });
    }
  });

  // ── 4. A retry rule and a real second attempt ────────────────────────────
  const RETRY: RetryRules = { maxAttempts: 2, retryOn: ["no_answer"], backoffMinutes: 5 };
  /** Attempt 1 unanswered and re-queued, then attempt 2 dialled. Returns both call ids. */
  const upToSecondAttempt = async () => {
    await seed(1, RETRY);
    const a1 = await dialOne(K(1));
    assert.deepEqual(await post(K(1), { callId: a1.callId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await contact(K(1)), { status: "queued", attempts: 1, call_state: "ended", unclaimed: true, waits: true }, "attempt 1: re-queued behind the backoff");
    assert.deepEqual(await campaign(), { status: "running", done: false });
    assert.equal((await dispatch()).size, 0, "the backoff holds: nothing dialled yet");
    // The test's only shortcut: the 5-minute backoff is over.
    await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 second' WHERE id = ${K(1)}`);
    const a2 = await dialOne(K(1));
    assert.equal(a2.room, `campaign__${C}__${K(1)}__2`, "attempt 2 gets its own room");
    assert.notEqual(a2.callId, a1.callId, "attempt 2 has its own call id");
    assert.deepEqual(await contact(K(1)), { status: "calling", attempts: 2, call_state: "dialing", unclaimed: false, waits: false });
    return { a1, a2 };
  };

  await test("4a retry rule: attempt 1 no_answer re-queues, the real attempt 2 is recorded: two rows, final status no_answer", async () => {
    const { a1, a2 } = await upToSecondAttempt();
    assert.deepEqual(await post(K(1), { callId: a2.callId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    const written = await calls(K(1));
    assert.equal(written.length, 2, "one row per attempt");
    assert.deepEqual(written.map((c) => c.worker_call_id).sort(), [a1.callId, a2.callId].sort());
    assert.deepEqual(await contact(K(1)), { status: "no_answer", attempts: 2, call_state: "ended", unclaimed: true, waits: false }, "no attempt left: terminal");
    assert.deepEqual(await campaign(), { status: "completed", done: true });
    assert.equal(await doneEvents(), 2, "one event per attempt");
  });

  await test("4b a late repeat of attempt 1 while attempt 2 is in flight changes nothing; attempt 2's result is still recorded", async () => {
    const { a1, a2 } = await upToSecondAttempt();
    const before = await allTables();

    const late = await post(K(1), { callId: a1.callId, outcome: "no_answer", seconds: 0 });
    assert.ok(okOf(late), `the late repeat answers success (${late.status} ${late.text})`);
    assert.equal((await calls(K(1))).length, 1, "the late repeat writes no row");
    assert.deepEqual(await contact(K(1)), { status: "calling", attempts: 2, call_state: "dialing", unclaimed: false, waits: false }, "the live attempt 2 is not re-queued");
    assert.deepEqual(changed(before, await allTables()), [], "the late repeat changes no table");
    assert.equal((await dispatch()).size, 0, "nothing more is dialled while attempt 2 is in flight");

    assert.deepEqual(await post(K(1), { callId: a2.callId, outcome: "connected", seconds: 75 }), { status: 200, text: OK_BODY });
    const written = await calls(K(1));
    assert.equal(written.length, 2, "attempt 2's own result is recorded");
    assert.deepEqual(written.find((c) => c.worker_call_id === a2.callId), { outcome: "connected", duration_seconds: 75, worker_call_id: a2.callId, phone_number: "+15550109001" });
    assert.deepEqual(await contact(K(1)), { status: "completed", attempts: 2, call_state: "ended", unclaimed: true, waits: false });
    assert.deepEqual(await campaign(), { status: "completed", done: true });
  });

  // ── 5. No call id: no identity ───────────────────────────────────────────
  await test("5 no x-call-id: the result has no identity, every POST is recorded as before", async () => {
    await seed(1);
    await dialOne(K(1));
    assert.deepEqual(await post(K(1), { callId: null, outcome: "no_answer", seconds: 59 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await post(K(1), { callId: null, outcome: "no_answer", seconds: 1 }), { status: 200, text: OK_BODY });
    assert.deepEqual((await calls(K(1))).map((c) => [c.worker_call_id, c.duration_seconds]), [[null, 1], [null, 59]]);
    // A malformed header is no identity either (lib/call-id.ts parseCallId).
    assert.deepEqual(await post(K(1), { callId: "bad id with spaces", outcome: "no_answer", seconds: 2 }), { status: 200, text: OK_BODY });
    assert.equal((await calls(K(1))).length, 3);
  });

  // ── 6. A first result is always recorded ─────────────────────────────────
  await test("6 a first result is recorded whatever the contact's status (and moves only a 'calling' contact); a call id is scoped to its contact", async () => {
    await seed(3);
    const rooms = await dispatch();
    const callId = hashCallId(rooms.get(K(1))!);
    // K1 is put back in the queue while its call is in flight (provoked: the
    // real relaunch never re-queues a 'calling' contact): its first result is
    // still recorded, but the contact is no longer 'calling', so it is not moved.
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', claimed_at = NULL WHERE id = ${K(1)}`);
    assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 20 }), { status: 200, text: OK_BODY });
    assert.equal((await calls(K(1))).length, 1);
    assert.equal((await contact(K(1))).status, "queued");
    // The SAME call id on two other contacts: each is that contact's first result.
    assert.deepEqual(await post(K(2), { callId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await post(K(3), { callId, outcome: "busy", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual([(await calls(K(2))).length, (await calls(K(3))).length], [1, 1]);
    assert.deepEqual([(await contact(K(2))).status, (await contact(K(3))).status], ["no_answer", "busy"]);
    assert.deepEqual(await campaign(), { status: "running", done: false }, "K1 is still queued");
    assert.equal(await doneEvents(), 3);
  });

  // ── 7. A repeat after a relaunch ─────────────────────────────────────────
  await test("7 a repeat arriving after the campaign was relaunched changes nothing", async () => {
    await seed(1);
    const { callId } = await dialOne(K(1));
    assert.deepEqual(await post(K(1), { callId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.equal((await contact(K(1))).status, "no_answer");
    assert.deepEqual(await campaign(), { status: "completed", done: true });
    // What POST /api/dashboard/campaigns/[id]/status { action: "start" } does to
    // a completed campaign (a relaunch): unanswered contacts back in the queue.
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', claimed_at = NULL, next_attempt_at = NULL WHERE id = ${K(1)}`);
    await db.execute(sql`UPDATE campaigns SET status = 'running', completed_at = NULL WHERE id = ${C}`);
    const before = await allTables();

    const again = await post(K(1), { callId, outcome: "no_answer", seconds: 0 });
    assert.ok(okOf(again), `the repeat answers success (${again.status} ${again.text})`);
    assert.equal((await calls(K(1))).length, 1, "the repeat writes no row");
    assert.equal((await contact(K(1))).status, "queued", "the relaunched contact stays in the queue");
    assert.deepEqual(await campaign(), { status: "running", done: false }, "the relaunched campaign is not completed again");
    assert.deepEqual(changed(before, await allTables()), [], "the repeat changes no table");
  });

  // ── 8. Capture on ────────────────────────────────────────────────────────
  await test("8 capture on: a repeat schedules no second capture and no second analysis", async () => {
    await seed(2);
    process.env.CAMPAIGN_CAPTURE = "on";
    try {
      const rooms = await dispatch();
      const callId = hashCallId(rooms.get(K(1))!);
      assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 42 }), { status: 200, text: OK_BODY });
      assert.deepEqual([captureTasks.length, analysisTasks.length], [1, 1], "presence: the first POST schedules one capture and one analysis");
      const again = await post(K(1), { callId, outcome: "connected", seconds: 42 });
      assert.ok(okOf(again), `the repeat answers success (${again.status} ${again.text})`);
      assert.deepEqual([captureTasks.length, analysisTasks.length], [1, 1], "the repeat schedules nothing more");
      assert.equal((await calls(K(1))).length, 1);
    } finally {
      delete process.env.CAMPAIGN_CAPTURE;
    }
  });

  // ── 9. A first POST that fails half-way ──────────────────────────────────
  await test("9 a first POST failing on the contact update leaves no row behind; its retry is recorded once", async () => {
    await seed(1);
    const { callId } = await dialOne(K(1));
    // Every UPDATE of campaign_contacts now fails (the database "blips" after
    // the call row is written). Throwaway database only.
    await db.execute(sql.raw(`CREATE FUNCTION ${FAIL_TRIGGER}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'mock contact update failure'; END $f$`));
    await db.execute(sql.raw(`CREATE TRIGGER ${FAIL_TRIGGER} BEFORE UPDATE ON campaign_contacts FOR EACH ROW EXECUTE FUNCTION ${FAIL_TRIGGER}()`));
    let failed: string;
    try {
      const r = await post(K(1), { callId, outcome: "connected", seconds: 42 });
      failed = r.status >= 500 ? `HTTP ${r.status}` : "";
      assert.ok(failed, `presence: the POST must fail while the contact cannot be updated (got ${r.status} ${r.text})`);
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
      failed = e instanceof Error ? e.message : String(e);
    }
    assert.ok(failed.length > 0, "presence: the POST failed");
    await dropFailTrigger();
    assert.equal((await calls(K(1))).length, 0, "the failed POST leaves no campaign_calls row (the worker will retry it)");
    assert.equal((await contact(K(1))).status, "calling", "the contact still waits for its result");
    assert.equal(analysisTasks.length, 0, "the failed POST scheduled nothing");

    // The worker's retry (same call id): recorded once, applied once.
    assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 42 }), { status: 200, text: OK_BODY });
    assert.equal((await calls(K(1))).length, 1, "the retry is the one recorded result");
    assert.deepEqual(await contact(K(1)), { status: "completed", attempts: 1, call_state: "ended", unclaimed: true, waits: false });
    assert.deepEqual(await campaign(), { status: "completed", done: true });
    assert.equal(analysisTasks.length, 1);
  });

  // ── 10. Nothing left the process ─────────────────────────────────────────
  await test("10 no network attempt during the suite (sensor proven), the dial module never reached", async () => {
    assert.deepEqual(network, [], "no network attempt during the suite");
    await assert.rejects(() => fetch("http://127.0.0.1:9/mock-presence-control"), /no network/, "presence: the network sensor refuses a request");
    assert.deepEqual(network, ["http://127.0.0.1:9/mock-presence-control"], "presence: the network sensor records a request");
    assert.equal(g.__campgateDials!.length, 0, "the dial module was never reached");
  });

  console.log(`campaign-result-repeat-db: ${passed} passed, ${failures.length} failed (of 11 cases)`);
  if (failures.length) {
    console.log(`RED: ${failures.map((f) => f.split(" ")[0]).join(", ")}`);
    process.exit(1);
  }
  console.log("ALL CAMPAIGN RESULT REPEAT DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
