// POST /api/agent/campaign-result and the LATE result: a result that arrives
// for a contact that is no longer 'calling' (the state the dial left it in).
// The rule: a first delivery always writes its campaign_calls row with the
// true outcome (nothing is lost: it is scheduled and logged as any result);
// the CONTACT is moved (retry or final status) only if, read under the row
// lock, it is still 'calling'. Otherwise the contact row is not written at
// all, and the campaign is never re-opened.
// Through the REAL route handler and the REAL dispatcher against a THROWAWAY
// Postgres; only the session and the dial are test doubles.
//
// Cases (every case seeds its own data and runs even after a red one):
//   1  control: a result for a 'calling' contact moves it; no `late` key
//   2  a released contact (ended 'failed' by the release pass, campaign
//      completed): a late no_answer under a retry rule records its row and
//      re-queues NOTHING; the campaign stays completed
//   3  a released contact: a late 'connected' records its row and is
//      scheduled; the contact stays 'failed', the campaign stays completed
//   4  a contact already final from a first result: another result (no call
//      id) records its row and does not move the contact
//   5  a contact back in the queue (relaunch) or claimed: a late result does
//      not move it and does not complete the campaign's contact
//   6  two different results for one 'calling' contact at the same instant
//      (5 rounds): one moves the contact, the other is late; one retry only
//   7  the `late` key: exactly `true` on a late result's event, absent
//      otherwise; nothing else is added; an owner's read of the event gets
//      no metadata at all
//   8  KNOWN LIMIT (pinned, to flip with the worker change "the message says
//      which try it belongs to"): released, relaunched and re-dialled, try
//      1's first result arriving during try 2 is applied to try 2's dial
//   9  a contact of another campaign: 404, nothing written on either side
//  10  no network attempt during the suite, the dial module never reached
// Before the rule: 2, 3, 4, 5, 6 and 7 are RED, and 8 at its last line only
// (try 2's own result, then late, used to overwrite the contact); 1 and 10
// are GREEN. 9 is RED without the campaign in the contact's read.
//
// Run with:  bash scripts/campaign-result-late-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CAMPAIGN_RESULT_LATE_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-result-late-db (run bash scripts/campaign-result-late-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)|OPENAI|REALTIME_API_KEY/i.test(k))) {
  throw new Error("refusing to run with LiveKit/Twilio/OpenAI env set");
}
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-result-late-db.sh");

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
const TENANT = id(0xb2);
const C = id(0xc2);
const K = (n: number) => id(0xe00 + n);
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
  const { ownerEventMetadata } = await import("../../lib/event-owner-metadata");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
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
      (${C}, ${TENANT}, 'Mock Late Result Campaign', 'running', 10, ${open}::jsonb, ${JSON.stringify(retry)}::jsonb, ${JSON.stringify(SCHEMA)}::jsonb)`);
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


  /** The whole contact row, to prove "not written at all". */
  const contactRow = async (contactId: string) =>
    String((await rows(sql`SELECT md5(x::text) AS h FROM campaign_contacts x WHERE id = ${contactId}`))[0].h);
  const campaignRow = async () => String((await rows(sql`SELECT md5(x::text) AS h FROM campaigns x WHERE id = ${C}`))[0].h);
  /** Metadata of every campaign_call_done event, oldest first. */
  const doneMeta = async () =>
    (await rows(sql`SELECT metadata FROM events WHERE event = 'campaign_call_done' ORDER BY created_at, id`)).map(
      (r) => (typeof r.metadata === "string" ? JSON.parse(r.metadata) : r.metadata) as Record<string, unknown>,
    );
  /** What the release pass writes on a contact whose result never came (lib/campaigns/release.ts). */
  const release = async (contactId: string) => {
    await db.execute(sql`UPDATE campaign_contacts SET status = 'failed', claimed_at = NULL, next_attempt_at = NULL,
      call_state = 'ended', call_state_at = now() WHERE id = ${contactId} AND status = 'calling'`);
  };
  const completeCampaign = async () => {
    await db.execute(sql`UPDATE campaigns SET status = 'completed', completed_at = now() WHERE id = ${C}`);
  };
  const RETRY: RetryRules = { maxAttempts: 3, retryOn: ["no_answer", "failed"], backoffMinutes: 5 };

  // ── 1. Control ───────────────────────────────────────────────────────────
  await test("1 control: a result for a 'calling' contact moves it (final, then a retry); no `late` key", async () => {
    await seed(2, RETRY);
    const rooms = await dispatch();
    assert.deepEqual(await post(K(1), { callId: hashCallId(rooms.get(K(1))!), outcome: "connected" }), { status: 200, text: OK_BODY });
    assert.deepEqual(await contact(K(1)), { status: "completed", attempts: 1, call_state: "ended", unclaimed: true, waits: false });
    assert.deepEqual(await post(K(2), { callId: hashCallId(rooms.get(K(2))!), outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await contact(K(2)), { status: "queued", attempts: 1, call_state: "ended", unclaimed: true, waits: true });
    const meta = await doneMeta();
    assert.equal(meta.length, 2);
    assert.ok(meta.every((m) => !("late" in m)), "a result that moves its contact carries no `late` key");
    assert.deepEqual(meta[1].retry, { inMinutes: 5 });
  });

  // ── 2. Released, then a late unanswered result under a retry rule ────────
  await test("2 released contact, campaign completed: a late no_answer under a retry rule records its row and re-queues nothing", async () => {
    await seed(1, RETRY);
    const { callId } = await dialOne(K(1));
    await release(K(1));
    await completeCampaign();
    assert.equal((await contact(K(1))).status, "failed", "presence: the contact was released");
    const [rowBefore, campBefore] = [await contactRow(K(1)), await campaignRow()];

    assert.deepEqual(await post(K(1), { callId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY }, "the worker gets its usual success");
    assert.deepEqual(await calls(K(1)), [{ outcome: "no_answer", duration_seconds: 0, worker_call_id: callId, phone_number: "+15550109001" }], "the true outcome is recorded");
    assert.equal(await contactRow(K(1)), rowBefore, "the contact row is not written at all (not re-queued)");
    assert.equal(await campaignRow(), campBefore, "the completed campaign is not touched");
    assert.equal((await dispatch()).size, 0, "nothing is dialled again");
    const meta = await doneMeta();
    assert.equal(meta.length, 1, "the call is still logged");
    assert.equal(meta[0].retry, null, "no retry announced");
  });

  // ── 3. Released, then a late answered result ─────────────────────────────
  await test("3 released contact: a late 'connected' records its row and is scheduled; the contact stays 'failed', the campaign completed", async () => {
    await seed(1);
    process.env.CAMPAIGN_CAPTURE = "on";
    try {
      const { callId } = await dialOne(K(1));
      await release(K(1));
      await completeCampaign();
      const [rowBefore, campBefore] = [await contactRow(K(1)), await campaignRow()];
      assert.deepEqual(await post(K(1), { callId, outcome: "connected", seconds: 61 }), { status: 200, text: OK_BODY });
      assert.deepEqual(await calls(K(1)), [{ outcome: "connected", duration_seconds: 61, worker_call_id: callId, phone_number: "+15550109001" }]);
      assert.deepEqual([analysisTasks.length, captureTasks.length], [1, 1], "the recorded call is analysed and captured like any other");
      assert.equal(await contactRow(K(1)), rowBefore, "the contact is not moved backwards or forwards");
      assert.equal(await campaignRow(), campBefore, "the campaign is not touched");
      // The same late result again is finding 9's repeat: nothing more.
      assert.ok(okOf(await post(K(1), { callId, outcome: "connected", seconds: 61 })));
      assert.equal((await calls(K(1))).length, 1);
      assert.deepEqual([analysisTasks.length, captureTasks.length], [1, 1]);
    } finally {
      delete process.env.CAMPAIGN_CAPTURE;
    }
  });

  // ── 4. Already final from a first result ─────────────────────────────────
  await test("4 a contact already final from a first result: another result (no call id) records its row, does not move the contact", async () => {
    await seed(2, RETRY);
    const rooms = await dispatch();
    assert.deepEqual(await post(K(1), { callId: hashCallId(rooms.get(K(1))!), outcome: "connected", seconds: 30 }), { status: 200, text: OK_BODY });
    const rowBefore = await contactRow(K(1));
    assert.deepEqual(await post(K(1), { callId: null, outcome: "failed", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.equal((await calls(K(1))).length, 2, "both results are recorded");
    assert.equal(await contactRow(K(1)), rowBefore, "the completed contact is not re-queued by a later 'failed'");
    assert.equal((await contact(K(2))).status, "calling", "the other contact is untouched");
    assert.deepEqual(await campaign(), { status: "running", done: false });
  });

  // ── 5. Back in the queue, or claimed ─────────────────────────────────────
  await test("5 a contact back in the queue (relaunch) or claimed: a late result does not move it", async () => {
    await seed(2);
    const rooms = await dispatch();
    await release(K(1));
    await release(K(2));
    // What a relaunch does to an unanswered contact; K2 is then claimed (provoked).
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', claimed_at = NULL, next_attempt_at = NULL WHERE id IN (${K(1)}, ${K(2)})`);
    await db.execute(sql`UPDATE campaign_contacts SET status = 'claimed', claimed_at = now() WHERE id = ${K(2)}`);
    const before = [await contactRow(K(1)), await contactRow(K(2)), await campaignRow()];
    assert.deepEqual(await post(K(1), { callId: hashCallId(rooms.get(K(1))!), outcome: "connected", seconds: 9 }), { status: 200, text: OK_BODY });
    assert.deepEqual(await post(K(2), { callId: hashCallId(rooms.get(K(2))!), outcome: "busy", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.deepEqual([(await calls(K(1))).length, (await calls(K(2))).length], [1, 1], "both rows recorded");
    assert.deepEqual([await contactRow(K(1)), await contactRow(K(2)), await campaignRow()], before, "neither contact nor the campaign is written");
  });

  // ── 6. Two different results at the same instant ─────────────────────────
  await test("6 two different results for one 'calling' contact at once (5 rounds): one moves it, the other is late", async () => {
    for (let round = 1; round <= 5; round++) {
      await seed(1, RETRY);
      const { callId } = await dialOne(K(1));
      const all = await Promise.all([
        post(K(1), { callId, outcome: "no_answer", seconds: 0 }),
        post(K(1), { callId: null, outcome: "no_answer", seconds: 1 }),
      ]);
      assert.ok(all.every(okOf), `round ${round}: both answer success`);
      assert.equal((await calls(K(1))).length, 2, `round ${round}: both rows recorded`);
      assert.deepEqual(await contact(K(1)), { status: "queued", attempts: 1, call_state: "ended", unclaimed: true, waits: true }, `round ${round}: re-queued once`);
      const meta = await doneMeta();
      assert.deepEqual(meta.map((m) => m.late === true).sort(), [false, true], `round ${round}: exactly one of the two is late`);
      assert.deepEqual(meta.map((m) => (m.retry === null ? "none" : "retry")).sort(), ["none", "retry"], `round ${round}: one retry announced`);
    }
  });

  // ── 7. The `late` key ────────────────────────────────────────────────────
  await test("7 the `late` key is exactly true on a late result's event, absent otherwise; an owner's read gets no metadata", async () => {
    await seed(2);
    const rooms = await dispatch();
    await release(K(1));
    assert.ok(okOf(await post(K(1), { callId: hashCallId(rooms.get(K(1))!), outcome: "busy", seconds: 0 })));
    assert.ok(okOf(await post(K(2), { callId: hashCallId(rooms.get(K(2))!), outcome: "busy", seconds: 0 })));
    const meta = await doneMeta();
    assert.equal(meta.length, 2);
    const late = meta.find((m) => m.contactId === K(1))!;
    const normal = meta.find((m) => m.contactId === K(2))!;
    assert.equal(late.late, true, "a boolean true, not a string or a number");
    assert.deepEqual(Object.keys(late).sort(), ["campaignId", "contactId", "durationSeconds", "late", "outcome", "retry"], "nothing else is added");
    assert.deepEqual(Object.keys(normal).sort(), ["campaignId", "contactId", "durationSeconds", "outcome", "retry"], "no `late` key on a result that moved its contact");
    // The event is class "tenant", but its metadata is not on the owner
    // allow-list (lib/event-owner-metadata.ts): a customer's read gets {}.
    assert.deepEqual(ownerEventMetadata("campaign_call_done", late), {});
  });

  // ── 8. Known limit, pinned ───────────────────────────────────────────────
  await test("8 KNOWN LIMIT (today's behaviour, pinned): released, relaunched, re-dialled: try 1's first result during try 2 is applied to try 2's dial", async () => {
    await seed(1);
    const a1 = await dialOne(K(1));
    await release(K(1));
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', claimed_at = NULL, next_attempt_at = NULL WHERE id = ${K(1)}`);
    const a2 = await dialOne(K(1));
    assert.equal(a2.room, `campaign__${C}__${K(1)}__2`, "presence: try 2 is in flight");
    assert.equal((await contact(K(1))).status, "calling");
    // The status alone cannot tell try 1's result from try 2's.
    assert.deepEqual(await post(K(1), { callId: a1.callId, outcome: "no_answer", seconds: 0 }), { status: 200, text: OK_BODY });
    assert.equal((await contact(K(1))).status, "no_answer", "KNOWN LIMIT: try 1's result ends the contact while try 2 is in flight");
    assert.ok(!("late" in (await doneMeta())[0]), "KNOWN LIMIT: it is not seen as late");
    // Try 2's own result is then the late one: recorded, the contact not moved.
    assert.deepEqual(await post(K(1), { callId: a2.callId, outcome: "connected", seconds: 50 }), { status: 200, text: OK_BODY });
    assert.equal((await calls(K(1))).length, 2);
    assert.equal((await contact(K(1))).status, "no_answer", "KNOWN LIMIT: try 2's true result does not reach the contact");
  });

  // ── 9. A contact of another campaign ─────────────────────────────────────
  await test("9 a result naming a contact of another campaign is refused: nothing written on either side; the right pair still applies", async () => {
    await seed(1);
    // Another customer's running campaign, which would retry this outcome.
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${id(0xb3)}, 'other@example.test', 'x', 'user', 'global', true)`);
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, concurrency, retry_rules) VALUES
      (${id(0xc3)}, ${id(0xb3)}, 'Mock Other Campaign', 'running', 1, ${JSON.stringify({ maxAttempts: 3, retryOn: ["no_answer"], backoffMinutes: 5 })}::jsonb)`);
    const { callId } = await dialOne(K(1));
    const before = await contact(K(1));
    assert.equal(before.status, "calling", "presence: the contact is in a call");
    const send = (campaignId: string) =>
      POST(new NextRequest(`${B}/api/agent/campaign-result`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-secret": SECRET, "x-call-id": callId },
        body: JSON.stringify({ campaignId, contactId: K(1), outcome: "no_answer", transcript: TRANSCRIPT, durationSeconds: 0 }),
      }));

    const wrong = await send(id(0xc3));
    assert.equal(wrong.status, 404);
    assert.deepEqual(await wrong.json(), { error: "contact_not_found" });
    assert.deepEqual(await contact(K(1)), before, "the contact is not moved");
    assert.equal((await rows(sql`SELECT id FROM campaign_calls`)).length, 0, "no call row, so no number in the other customer's campaign");
    assert.equal(analysisTasks.length, 0, "nothing scheduled");
    assert.deepEqual((await rows(sql`SELECT status FROM campaigns ORDER BY id`)).map((c) => c.status), ["running", "running"]);

    assert.equal((await send(C)).status, 200);
    assert.equal((await contact(K(1))).status, "no_answer", "presence: the right pair applies");
  });

  // ── 10. Nothing left the process ─────────────────────────────────────────
  await test("10 no network attempt during the suite (sensor proven), the dial module never reached", async () => {
    assert.deepEqual(network, [], "no network attempt during the suite");
    await assert.rejects(() => fetch("http://127.0.0.1:9/mock-presence-control"), /no network/, "presence: the network sensor refuses a request");
    assert.deepEqual(network, ["http://127.0.0.1:9/mock-presence-control"], "presence: the network sensor records a request");
    assert.equal(g.__campgateDials!.length, 0, "the dial module was never reached");
  });

  console.log(`campaign-result-late-db: ${passed} passed, ${failures.length} failed (of 10 cases)`);
  if (failures.length) {
    console.log(`RED: ${failures.map((f) => f.split(" ")[0]).join(", ")}`);
    process.exit(1);
  }
  console.log("ALL CAMPAIGN RESULT LATE DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
