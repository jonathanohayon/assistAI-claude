// A campaign TEST CALL's contact (campaign_contacts.vars.__test = "true") is
// dialled ONCE, by the test call, and never again by the campaign. Through the
// REAL test-call, campaign-result and status route handlers and the REAL
// dispatcher + claim, against a THROWAWAY Postgres. Only the session and the
// dial are test doubles (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs):
// every dial lands in globalThis.__campgateDials, nothing reaches a provider.
//   (e) the test-call route writes its marked row and dials once (unchanged);
//   (a) a test call not picked up on a campaign that retries: the row ends in
//       its terminal status, is never queued, and no dispatcher tick dials it;
//   (b) presence control: a REAL contact, same campaign, same outcome, IS
//       queued again and dialled again once its backoff has passed;
//   (c) relaunch of a completed campaign: unreached test rows are not queued
//       or dialled, the unreached real contact is;
//   (d) a test call that connected stays 'completed' (unchanged).
// Every case runs even after a red one; the file exits 1 if any check failed.
// Run with:  bash scripts/campaign-test-contact-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555010 numbers).

import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

const url = process.env.CAMPAIGN_TEST_CONTACT_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-test-contact-db (run bash scripts/campaign-test-contact-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-test-contact-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
delete process.env.CAMPAIGN_DISPATCH;
// No network: blocked BEFORE any app module is imported. An attempt throws
// AND is recorded, so one swallowed by a catch still fails the file.
const networkAttempts: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  networkAttempts.push(u);
  throw new Error(`test: unexpected network call to ${u}`);
}) as typeof fetch;

type Dial = { phoneNumber: string; fromNumber?: string; roomName: string; campaignId: string; contactId: string; userId: string };
type G = {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Dial[];
};
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const OWNER = id(0xad); // an admin: passes the plan gate on its own campaigns
const CAMPAIGN = id(0xc1);
const LINE = "+15550100001"; // the owner's number = the campaign's caller id
const TEST_PHONE = "+15550109900"; // the owner's own phone, given to the test call
const TEST_PHONE_2 = "+15550109901";
const REAL_PHONE = "+15550109001"; // a real lead
const DONE_PHONE = "+15550109002"; // a real lead already reached
const B = "http://localhost";
const ON = { env: { CAMPAIGN_DISPATCH: "on" } };
const RETRY_NO_ANSWER = { maxAttempts: 3, retryOn: ["no_answer"], backoffMinutes: 30 };
const NO_RETRY = { maxAttempts: 1, retryOn: [], backoffMinutes: 30 };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const testCall = await import("../../app/api/dashboard/campaigns/[id]/test-call/route");
  const status = await import("../../app/api/dashboard/campaigns/[id]/status/route");
  const result = await import("../../app/api/agent/campaign-result/route");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };

  // ── Soft checks: a red check is recorded and the run goes on, so one run
  //    shows every case's verdict. A thrown error (a broken precondition)
  //    ends its own case only.
  const failures: string[] = [];
  let current = "";
  const check = (cond: boolean, msg: string) => {
    if (cond) return;
    failures.push(`${current}: ${msg}`);
    console.log(`    FAIL ${current}: ${msg}`);
  };
  const same = (actual: unknown, expected: unknown, msg: string) =>
    check(isDeepStrictEqual(actual, expected), `${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  async function scenario(name: string, fn: () => Promise<void>) {
    current = name;
    const before = failures.length;
    try {
      await fn();
    } catch (e) {
      failures.push(`${name}: threw ${e instanceof Error ? e.message : String(e)}`);
      console.log(`    FAIL ${name}: threw`, e);
    }
    console.log(failures.length === before ? `  ok ${name}` : `  RED ${name} (${failures.length - before} failed check(s))`);
  }

  // ── Fixtures ──────────────────────────────────────────────────────────
  async function seed(campaignStatus: string, retryRules: object) {
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`DELETE FROM app_settings`); // also the test-call rate limit's counters
    await db.execute(sql`DELETE FROM users`); // cascades to campaigns, contacts, calls, numbers
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${OWNER}, 'owner@example.test', 'x', 'admin', 'essential', true)`);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${OWNER}, ${LINE})`);
    const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window, retry_rules) VALUES
      (${CAMPAIGN}, ${OWNER}, 'Mock Campaign', ${campaignStatus}, ${LINE}, 5, ${open}::jsonb, ${JSON.stringify(retryRules)}::jsonb)`);
    g.__campgateDials = [];
    g.__campgateSession = { user: { id: OWNER, email: "owner@example.test" } };
  }
  const addReal = (phone: string, name: string, contactStatus = "queued", attempts = 0) =>
    db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, status, attempts)
      VALUES (${CAMPAIGN}, ${OWNER}, ${phone}, ${name}, ${contactStatus}, ${attempts})`);

  type Contact = { id: string; status: string; attempts: number; contactName: string; vars: unknown; backoff: "none" | "future" | "due"; claimed: boolean };
  const contactsOf = async (phone: string): Promise<Contact[]> =>
    (
      await rows(sql`SELECT id, status, attempts, contact_name, vars::text AS vars, claimed_at IS NOT NULL AS claimed,
          CASE WHEN next_attempt_at IS NULL THEN 'none' WHEN next_attempt_at > now() THEN 'future' ELSE 'due' END AS backoff
        FROM campaign_contacts WHERE campaign_id = ${CAMPAIGN} AND phone_number = ${phone} ORDER BY created_at, id`)
    ).map((r) => ({
      id: String(r.id),
      status: String(r.status),
      attempts: Number(r.attempts),
      contactName: String(r.contact_name),
      vars: JSON.parse(String(r.vars)),
      backoff: r.backoff as Contact["backoff"],
      claimed: r.claimed === true,
    }));
  const contactOf = async (phone: string): Promise<Contact> => {
    const list = await contactsOf(phone);
    assert.equal(list.length, 1, `exactly one contact row for ${phone}`);
    return list[0];
  };
  const dialsTo = (phone: string) => g.__campgateDials!.filter((d) => d.phoneNumber === phone);
  const campaignStatus = async () => String((await rows(sql`SELECT status FROM campaigns WHERE id = ${CAMPAIGN}`))[0].status);

  // ── The three real routes, called in-process ──────────────────────────
  const read = async (p: Promise<Response> | Response) => {
    const res = await p;
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Record<string, unknown> | null };
  };
  const ctx = { params: Promise.resolve({ id: CAMPAIGN }) };
  const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    new NextRequest(`${B}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  /** The owner's "test call now" button. Returns the marked contact's id. */
  const placeTestCall = async (phone: string) => {
    const r = await read(testCall.POST(json(`/api/dashboard/campaigns/${CAMPAIGN}/test-call`, { phoneNumber: phone }), ctx));
    assert.equal(r.status, 200, `test call accepted (${JSON.stringify(r.body)})`);
    const [row] = await rows(sql`SELECT id FROM campaign_contacts
      WHERE campaign_id = ${CAMPAIGN} AND phone_number = ${phone} AND vars->>'__test' = 'true' ORDER BY created_at DESC LIMIT 1`);
    assert.ok(row, "the test call wrote its marked contact");
    return { response: r, contactId: String(row.id) };
  };
  /** The worker's end-of-call report. */
  const postResult = async (contactId: string, outcome: string) => {
    const r = await read(
      result.POST(json("/api/agent/campaign-result", { campaignId: CAMPAIGN, contactId, outcome, durationSeconds: 0 }, { "x-internal-secret": "mock-internal-secret" })),
    );
    assert.equal(r.status, 200, `campaign-result ${outcome} accepted (${JSON.stringify(r.body)})`);
  };
  /** One cron tick of the real dispatcher (real claim; the dial is the module double). */
  const tick = () => dispatchDueJobs(10, "cron", ON);
  /**
   * The campaign's backoff has passed: every QUEUED contact of the campaign
   * waiting on next_attempt_at becomes due. No filter on the marker: a test
   * row that had been queued would be due too.
   */
  const backoffPasses = () =>
    db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 minute'
      WHERE campaign_id = ${CAMPAIGN} AND status = 'queued' AND next_attempt_at IS NOT NULL`);

  // (e) The test-call route: its marked row, one dial. Unchanged behaviour.
  await scenario("(e) the test call writes its marked row and dials once", async () => {
    await seed("draft", RETRY_NO_ANSWER);
    const { response, contactId } = await placeTestCall(TEST_PHONE);
    same(Object.keys(response.body ?? {}).sort(), ["ok", "roomName"], "response keys");
    same(response.body?.ok, true, "response ok");
    check(new RegExp(`^campaign__${CAMPAIGN}__${contactId}__test\\d+$`).test(String(response.body?.roomName)), `room name campaign__<campaign>__<contact>__test<ms>, got ${String(response.body?.roomName)}`);
    const all = await rows(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE campaign_id = ${CAMPAIGN}`);
    same(all[0].n, 1, "one contact row written");
    const row = await contactOf(TEST_PHONE);
    same({ status: row.status, attempts: row.attempts, contactName: row.contactName, vars: row.vars }, { status: "calling", attempts: 1, contactName: "Test", vars: { __test: "true" } }, "the test contact as written");
    same(g.__campgateDials!.length, 1, "dials placed");
    const [dial] = g.__campgateDials!;
    same({ phoneNumber: dial?.phoneNumber, fromNumber: dial?.fromNumber, campaignId: dial?.campaignId, contactId: dial?.contactId, userId: dial?.userId }, { phoneNumber: TEST_PHONE, fromNumber: LINE, campaignId: CAMPAIGN, contactId, userId: OWNER }, "the dial");
    same(dial?.roomName, response.body?.roomName, "the dialled room is the returned one");
  });

  // (a) + (b) One running campaign that retries no_answer up to 3 attempts:
  //     the owner's test call and a real lead both go unanswered.
  await scenario("(a) a test call not picked up is never queued or dialled again / (b) a real contact is", async () => {
    await seed("running", RETRY_NO_ANSWER);
    await addReal(REAL_PHONE, "Mock Alice");
    const { contactId: testId } = await placeTestCall(TEST_PHONE);
    assert.equal(dialsTo(TEST_PHONE).length, 1, "setup: the test call dialled once");
    assert.deepEqual(await tick(), { claimed: 1, dialed: 1, failed: 0 }, "setup: the first tick dials the real contact only");
    const realId = (await contactOf(REAL_PHONE)).id;
    assert.equal(dialsTo(REAL_PHONE).length, 1, "setup: the real contact dialled once");

    // Nobody picks up: first the test call, then the real contact.
    await postResult(testId, "no_answer");
    const testAfterResult = await contactOf(TEST_PHONE);
    same({ status: testAfterResult.status, attempts: testAfterResult.attempts, backoff: testAfterResult.backoff }, { status: "no_answer", attempts: 1, backoff: "none" }, "(a) the test contact after its no_answer result");
    await postResult(realId, "no_answer");
    const realAfterResult = await contactOf(REAL_PHONE);
    same({ status: realAfterResult.status, attempts: realAfterResult.attempts, backoff: realAfterResult.backoff }, { status: "queued", attempts: 1, backoff: "future" }, "(b) the real contact after its no_answer result");
    same(await campaignStatus(), "running", "the campaign is still running (the real contact waits for its retry)");

    // Within the backoff nothing is dialled.
    same(await tick(), { claimed: 0, dialed: 0, failed: 0 }, "a tick within the backoff");

    // The backoff passes; the cron ticks three times.
    await backoffPasses();
    const ticks = [await tick(), await tick(), await tick()];
    same(dialsTo(TEST_PHONE).length, 1, "(a) dials to the test number over the whole run (the test call's own, never the dispatcher's)");
    same(dialsTo(REAL_PHONE).length, 2, "(b) dials to the real contact (first attempt + one retry)");
    same(ticks, [{ claimed: 1, dialed: 1, failed: 0 }, { claimed: 0, dialed: 0, failed: 0 }, { claimed: 0, dialed: 0, failed: 0 }], "the three ticks after the backoff");
    const testEnd = await contactOf(TEST_PHONE);
    same({ status: testEnd.status, attempts: testEnd.attempts, claimed: testEnd.claimed }, { status: "no_answer", attempts: 1, claimed: false }, "(a) the test contact at the end");
    const realEnd = await contactOf(REAL_PHONE);
    same({ status: realEnd.status, attempts: realEnd.attempts }, { status: "calling", attempts: 2 }, "(b) the real contact at the end (its retry in flight)");
    same(g.__campgateDials!.length, 3, "dials in all (test call + real first attempt + real retry)");
  });

  // (a') Every outcome the campaign retries, on a campaign that retries all four.
  await scenario("(a') a test call never retries, whatever the retried outcome", async () => {
    for (const [i, outcome] of (["no_answer", "busy", "voicemail", "failed"] as const).entries()) {
      await seed("running", { maxAttempts: 3, retryOn: ["no_answer", "busy", "voicemail", "failed"], backoffMinutes: 30 });
      await addReal(REAL_PHONE, "Mock Alice"); // keeps the campaign open
      const { contactId } = await placeTestCall(TEST_PHONE);
      await postResult(contactId, outcome);
      const row = await contactOf(TEST_PHONE);
      same({ status: row.status, attempts: row.attempts, backoff: row.backoff }, { status: outcome, attempts: 1, backoff: "none" }, `#${i} the test contact after ${outcome}`);
    }
  });

  // (c) Relaunch of a completed campaign. No retry rule here, so the test
  //     rows reach their terminal status on any tree: only the relaunch's
  //     re-queue is under test.
  await scenario("(c) a relaunch queues and dials the unreached real contact, never the test rows", async () => {
    await seed("completed", NO_RETRY);
    const { contactId: testNoAnswer } = await placeTestCall(TEST_PHONE);
    const { contactId: testFailed } = await placeTestCall(TEST_PHONE_2);
    await postResult(testNoAnswer, "no_answer");
    await postResult(testFailed, "failed");
    assert.equal((await contactOf(TEST_PHONE)).status, "no_answer", "setup: a test row in no_answer");
    assert.equal((await contactOf(TEST_PHONE_2)).status, "failed", "setup: a test row in failed");
    await addReal(REAL_PHONE, "Mock Alice", "no_answer", 1);
    await addReal(DONE_PHONE, "Mock Bob", "completed", 1);
    assert.equal(await campaignStatus(), "completed", "setup: the campaign is completed");
    assert.equal(g.__campgateDials!.length, 2, "setup: the two test calls dialled once each");

    // The start dispatches through the dispatcher's own switch.
    process.env.CAMPAIGN_DISPATCH = "on";
    let started: Awaited<ReturnType<typeof read>>;
    try {
      started = await read(status.POST(json(`/api/dashboard/campaigns/${CAMPAIGN}/status`, { action: "start" }), ctx));
    } finally {
      delete process.env.CAMPAIGN_DISPATCH;
    }
    assert.equal(started.status, 200, `relaunch accepted (${JSON.stringify(started.body)})`);
    same((started.body?.campaign as { status?: string } | undefined)?.status, "running", "the campaign runs again");
    same(started.body?.dispatch, { claimed: 1, dialed: 1, failed: 0 }, "the relaunch's own dispatch (the real contact only)");
    const ticks = [await tick(), await tick()];
    same(ticks, [{ claimed: 0, dialed: 0, failed: 0 }, { claimed: 0, dialed: 0, failed: 0 }], "the cron ticks after the relaunch");

    same(dialsTo(REAL_PHONE).length, 1, "the unreached real contact is dialled by the relaunch");
    same(dialsTo(TEST_PHONE).length, 1, "dials to the no_answer test number (the test call's own only)");
    same(dialsTo(TEST_PHONE_2).length, 1, "dials to the failed test number (the test call's own only)");
    same(dialsTo(DONE_PHONE).length, 0, "the reached real contact is not dialled");
    const t1 = await contactOf(TEST_PHONE);
    const t2 = await contactOf(TEST_PHONE_2);
    const real = await contactOf(REAL_PHONE);
    const done = await contactOf(DONE_PHONE);
    same({ status: t1.status, attempts: t1.attempts }, { status: "no_answer", attempts: 1 }, "the no_answer test row after the relaunch");
    same({ status: t2.status, attempts: t2.attempts }, { status: "failed", attempts: 1 }, "the failed test row after the relaunch");
    same({ status: real.status, attempts: real.attempts }, { status: "calling", attempts: 2 }, "the real contact after the relaunch");
    same({ status: done.status, attempts: done.attempts }, { status: "completed", attempts: 1 }, "the reached real contact after the relaunch");
  });

  // (d) A test call that connected: 'completed', as before.
  await scenario("(d) a test call that connected stays completed", async () => {
    await seed("running", RETRY_NO_ANSWER);
    await addReal(REAL_PHONE, "Mock Alice"); // queued: keeps the campaign open
    const { contactId } = await placeTestCall(TEST_PHONE);
    await postResult(contactId, "connected");
    const row = await contactOf(TEST_PHONE);
    same({ status: row.status, attempts: row.attempts, backoff: row.backoff, vars: row.vars }, { status: "completed", attempts: 1, backoff: "none", vars: { __test: "true" } }, "the test contact after a connected result");
    await backoffPasses();
    same(await tick(), { claimed: 1, dialed: 1, failed: 0 }, "the next tick dials the real contact only");
    same(dialsTo(TEST_PHONE).length, 1, "dials to the test number");
    same((await contactOf(TEST_PHONE)).status, "completed", "the test contact after a tick");
  });

  current = "network";
  same(networkAttempts, [], "no network call attempted");

  if (failures.length) {
    console.log(`\n${failures.length} FAILED CHECK(S):`);
    for (const f of failures) console.log(`  - ${f}`);
    console.log("CAMPAIGN TEST CONTACT DB TESTS FAILED");
    process.exit(1);
  }
  console.log("ALL CAMPAIGN TEST CONTACT DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
