// A dial that fails ON OUR SIDE (the dialer throws: trunk refusal, LiveKit
// error...) through the REAL dispatchDueJobs and the REAL claimCampaignJobs
// against a THROWAWAY Postgres. The dial is a test double twice over: the
// module hooks (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs) swap
// @/lib/campaigns/dial, and the dispatcher gets an injected dialer that
// throws for chosen numbers. Nothing ever reaches a provider.
//
// The rule (independent of the campaign's own retry rules, which are about
// the called person: no answer, busy...):
//   - 1st failed dial → queued again, next try in about 5 minutes;
//   - 2nd failed dial → queued again, next try in about 10 minutes;
//   - 3rd failed dial → 'failed', never dialled again by the dispatcher.
// Before the fix the contact was queued again with NO next_attempt_at and
// with no limit on attempts: claimed and dialled at every cron tick, for ever.
//
// The rule applies ONLY to a dial that certainly placed no call. A dial whose
// outcome is unknown (lib/campaigns/dial-outcome.ts: the request left, then a
// timeout or a lost connection) never goes through it: case (e).
//
// Run with:  bash scripts/campaign-dial-failure-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.DIAL_FAILURE_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-dial-failure-db (run bash scripts/campaign-dial-failure-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-dial-failure-db.sh");
process.env.DATABASE_URL = url;
delete process.env.CAMPAIGN_DISPATCH;

// Nothing leaves the process: every fetch is recorded and refused, BEFORE any
// app module is imported. The suite fails at the end on any attempt.
const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;

type G = { __campgateDials?: Array<Record<string, unknown>> };
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT = id(0xb1); // paying account: never refused by the trial gate
const TRIAL_USER = id(0xb2); // the injected trial gate refuses this account
const CAMPAIGN = id(0xc1); // TENANT, running, 24/7 UTC, concurrency 5
const TRIAL_CAMPAIGN = id(0xc2); // TRIAL_USER, running, 24/7 UTC, concurrency 5
const BLOCKED = id(0xd1); // its dial ALWAYS throws
const FINE = id(0xd2); // its dial succeeds
const FINE_LATE = id(0xd3); // added later: its dial succeeds too
const GATED = id(0xd4); // refused by the trial gate before any dial
const BLOCKED_NUMBER = "+15550109001";
const FINE_NUMBER = "+15550109002";
const FINE_LATE_NUMBER = "+15550109003";
const GATED_NUMBER = "+15550109004";
const UNKNOWN = id(0xd5); // added last: its dial fails with an UNKNOWN outcome (the phone may be ringing)
const UNKNOWN_NUMBER = "+15550109005";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
  /** One contact; wait_s = seconds from the DATABASE's now() to next_attempt_at (null if none). */
  const contact = async (contactId: string) => {
    const [r] = await rows(sql`
      SELECT status, attempts, claimed_at, next_attempt_at, call_state, call_state_at,
        extract(epoch FROM (next_attempt_at - now()))::float8 AS wait_s
      FROM campaign_contacts WHERE id = ${contactId}`);
    assert.ok(r, `contact ${contactId} exists`);
    return {
      status: String(r.status),
      attempts: Number(r.attempts),
      claimedAt: r.claimed_at,
      nextAttemptAt: r.next_attempt_at,
      callState: String(r.call_state),
      callStateAt: r.call_state_at,
      waitS: r.wait_s === null ? null : Number(r.wait_s),
    };
  };
  /** next_attempt_at is about `minutes` ahead: a window of one minute each side, never an exact instant. */
  const assertWaits = (c: Awaited<ReturnType<typeof contact>>, minutes: number, what: string) => {
    assert.notEqual(c.nextAttemptAt, null, `${what}: next_attempt_at is set`);
    assert.ok(
      c.waitS !== null && c.waitS > (minutes - 1) * 60 && c.waitS < (minutes + 1) * 60,
      `${what}: next_attempt_at about ${minutes} min ahead (got ${c.waitS} s)`,
    );
  };
  /** The backoff has elapsed (set by UPDATE: the suite never waits). */
  const makeDue = (contactId: string) =>
    db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 second' WHERE id = ${contactId}`);

  await db.execute(sql`DELETE FROM events`);
  await db.execute(sql`DELETE FROM app_settings`);
  await db.execute(sql`DELETE FROM users`); // cascades to campaigns and contacts
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
    (${TENANT}, 'tenant@example.test', 'x', 'user', 'global', true),
    (${TRIAL_USER}, 'trial@example.test', 'x', 'user', 'global', true)`);
  const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });
  await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window) VALUES
    (${CAMPAIGN}, ${TENANT}, 'Mock Campaign', 'running', '', 5, ${open}::jsonb),
    (${TRIAL_CAMPAIGN}, ${TRIAL_USER}, 'Mock Trial Campaign', 'running', '', 5, ${open}::jsonb)`);
  await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name, created_at) VALUES
    (${BLOCKED}, ${CAMPAIGN}, ${TENANT}, ${BLOCKED_NUMBER}, 'Mock Blocked', now() - interval '4 minutes'),
    (${FINE}, ${CAMPAIGN}, ${TENANT}, ${FINE_NUMBER}, 'Mock Fine', now() - interval '3 minutes'),
    (${GATED}, ${TRIAL_CAMPAIGN}, ${TRIAL_USER}, ${GATED_NUMBER}, 'Mock Gated', now() - interval '2 minutes')`);
  g.__campgateDials = [];

  // Injected doubles around the REAL claim: every claimed contact and every
  // dial try is recorded per contact. The dialer throws for BLOCKED only.
  const dialTries: Record<string, number> = {};
  let lastClaimed: string[] = [];
  const deps = {
    env: { CAMPAIGN_DISPATCH: "on" },
    claim: (async (...a: Parameters<typeof claimCampaignJobs>) => {
      const jobs = await claimCampaignJobs(...a);
      lastClaimed = jobs.map((j) => j.contactId);
      return jobs;
    }) as typeof claimCampaignJobs,
    dial: (async (o: { roomName: string; contactId: string; phoneNumber: string }) => {
      dialTries[o.contactId] = (dialTries[o.contactId] ?? 0) + 1;
      if (o.phoneNumber === BLOCKED_NUMBER) throw new Error("mock trunk refusal");
      if (o.phoneNumber === UNKNOWN_NUMBER) throw Object.assign(new Error("mock: the request timed out"), { dialOutcome: "unknown" });
      return { roomName: o.roomName, participantId: "PA_mock" };
    }) as never,
    salesTrialGate: async (userId: string) => (userId === TRIAL_USER ? ("sales_trial_ended" as const) : null),
    expiredGate: async () => false,
  };
  const tick = async () => {
    lastClaimed = [];
    const r = await dispatchDueJobs(10, "cron", deps);
    return { claimed: r.claimed, dialed: r.dialed, failed: r.failed };
  };
  const tries = (contactId: string) => dialTries[contactId] ?? 0;

  // (a) + (c) First tick: BLOCKED fails, FINE is dialled, GATED is refused by the trial gate.
  assert.deepEqual(await tick(), { claimed: 3, dialed: 1, failed: 1 }, "tick 1: three claimed, one dialled, one failed");
  assert.equal(tries(BLOCKED), 1, "tick 1: BLOCKED tried once");

  // (c) Presence control: a dial that succeeds is dialled and marked 'calling'.
  assert.equal(tries(FINE), 1, "tick 1: FINE dialled once");
  const fine = await contact(FINE);
  assert.deepEqual(
    [fine.status, fine.attempts, fine.callState, fine.nextAttemptAt],
    ["calling", 1, "dialing", null],
    "FINE: calling, 1 attempt, call_state dialing, no next_attempt_at",
  );
  // (c) A dial refused by the trial gate is un-claimed exactly as before:
  //     never dialled, the attempt given back, no backoff.
  const assertGatedUnclaimed = async (what: string) => {
    const c = await contact(GATED);
    assert.equal(tries(GATED), 0, `${what}: GATED never dialled`);
    assert.deepEqual(
      [c.status, c.attempts, c.claimedAt, c.nextAttemptAt],
      ["queued", 0, null, null],
      `${what}: GATED queued, attempts given back (0), no claimed_at, no next_attempt_at`,
    );
  };
  await assertGatedUnclaimed("tick 1");

  // (a) The failed dial: queued again, the claim released, and it WAITS about 5 minutes.
  let blocked = await contact(BLOCKED);
  assert.deepEqual(
    [blocked.status, blocked.attempts, blocked.claimedAt, blocked.callState, blocked.callStateAt],
    ["queued", 1, null, "", null],
    "after failure 1: BLOCKED queued, 1 attempt, claim released, call state cleared",
  );
  assertWaits(blocked, 5, "after failure 1");
  // (a) A second, immediate tick neither claims nor dials it. This is the
  //     assertion that matters: before the fix it was dialled at every tick.
  const second = await tick();
  assert.ok(!lastClaimed.includes(BLOCKED), "immediate tick: BLOCKED is not claimed");
  assert.equal(tries(BLOCKED), 1, "immediate tick: BLOCKED is not dialled again");
  assert.equal(second.failed, 0, "immediate tick: no failed dial");
  assert.ok(lastClaimed.includes(GATED), "immediate tick: GATED is still claimed (then refused), as before");
  await assertGatedUnclaimed("immediate tick");
  assert.equal((await contact(BLOCKED)).attempts, 1, "immediate tick: BLOCKED attempts unchanged");
  console.log("  ok (a) failure 1: queued, next_attempt_at about 5 min ahead; an immediate tick neither claims nor dials it");
  console.log("  ok (c) presence: FINE dialled once and 'calling'; GATED (trial gate) un-claimed as before, attempts 0, no next_attempt_at");

  // (b) The backoff has elapsed: second failure, about 10 minutes this time.
  await makeDue(BLOCKED);
  const third = await tick();
  assert.ok(lastClaimed.includes(BLOCKED), "backoff elapsed: BLOCKED is claimed again");
  assert.equal(third.failed, 1);
  assert.equal(tries(BLOCKED), 2, "backoff elapsed: BLOCKED tried a second time");
  blocked = await contact(BLOCKED);
  assert.deepEqual([blocked.status, blocked.attempts, blocked.claimedAt], ["queued", 2, null], "after failure 2: queued, 2 attempts, claim released");
  assertWaits(blocked, 10, "after failure 2");
  await tick();
  assert.equal(tries(BLOCKED), 2, "after failure 2: an immediate tick does not dial it");
  console.log("  ok (b) failure 2: queued, next_attempt_at about 10 min ahead; an immediate tick does not dial it");

  // (b) Third failure: 'failed', no next_attempt_at, never dialled again.
  //     A new contact added now is still dialled in that same tick (presence).
  await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name) VALUES
    (${FINE_LATE}, ${CAMPAIGN}, ${TENANT}, ${FINE_LATE_NUMBER}, 'Mock Fine Late')`);
  await makeDue(BLOCKED);
  const fourth = await tick();
  assert.equal(fourth.failed, 1);
  assert.equal(fourth.dialed, 1, "the tick of the third failure still dials the new contact");
  assert.equal(tries(BLOCKED), 3, "BLOCKED tried a third time");
  assert.equal(tries(FINE_LATE), 1, "FINE_LATE dialled once");
  assert.equal((await contact(FINE_LATE)).status, "calling", "FINE_LATE: calling");
  blocked = await contact(BLOCKED);
  assert.deepEqual(
    [blocked.status, blocked.attempts, blocked.claimedAt, blocked.nextAttemptAt],
    ["failed", 3, null, null],
    "after failure 3: BLOCKED failed, 3 attempts, claim released, no next_attempt_at",
  );
  for (let i = 0; i < 3; i++) {
    await tick();
    assert.ok(!lastClaimed.includes(BLOCKED), `later tick ${i + 1}: BLOCKED is not claimed`);
  }
  assert.equal(tries(BLOCKED), 3, "later ticks: BLOCKED is never dialled again (3 tries in all)");
  assert.deepEqual([tries(FINE), tries(FINE_LATE)], [1, 1], "the contacts in a call were dialled once each");
  await assertGatedUnclaimed("later ticks");
  const failedEvents = await rows(sql`SELECT count(*)::int AS n FROM events
    WHERE event = 'campaign_dial_failed' AND user_id = ${TENANT}`);
  assert.equal(Number(failedEvents[0].n), 3, "one campaign_dial_failed event per failed dial: three");
  console.log("  ok (b) failure 3: 'failed', next_attempt_at null; three later ticks never claim or dial it (3 tries in all)");

  // Information for the reader, NOT asserted: no call result is ever posted
  // for a contact that failed at dial time. dispatchDueJobs itself never
  // completes a campaign: a result post (app/api/agent/campaign-result) does,
  // and so does the cron tick's sweep (lib/campaigns/release.ts), which this
  // suite does not run.
  const [campaignNow] = await rows(sql`SELECT status FROM campaigns WHERE id = ${CAMPAIGN}`);
  console.log(`  note: campaign status after the third failure: ${String(campaignNow.status)} (two other contacts are in a call)`);

  // (d) Relaunch. The status route (app/api/dashboard/campaigns/[id]/status,
  //     action "start" on a completed / archived campaign) re-queues every
  //     contact that did not get through with EXACTLY this UPDATE, then sets
  //     the campaign running. It does NOT reset `attempts`. So the relaunched
  //     contact keeps its 3 attempts: the next claim makes it 4, and if its
  //     dial fails again it goes STRAIGHT to 'failed' (one try per relaunch,
  //     no 5 / 10 minute retries). Asserted below as the actual behaviour.
  await db.execute(sql`UPDATE campaigns SET status = 'completed', completed_at = now() WHERE id = ${CAMPAIGN}`);
  await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', claimed_at = NULL, next_attempt_at = NULL
    WHERE campaign_id = ${CAMPAIGN} AND status IN ('failed', 'no_answer', 'voicemail', 'busy', 'skipped')`);
  await db.execute(sql`UPDATE campaigns SET status = 'running', completed_at = NULL WHERE id = ${CAMPAIGN}`);
  blocked = await contact(BLOCKED);
  assert.deepEqual(
    [blocked.status, blocked.attempts, blocked.nextAttemptAt],
    ["queued", 3, null],
    "relaunch: the failed contact is queued again, due now, its attempts NOT reset",
  );
  assert.equal((await contact(FINE)).status, "calling", "relaunch: a contact in a call is left alone");
  const relaunched = await tick();
  assert.ok(lastClaimed.includes(BLOCKED), "relaunch: BLOCKED is claimed again");
  assert.equal(relaunched.failed, 1);
  assert.equal(tries(BLOCKED), 4, "relaunch: BLOCKED is tried once more");
  blocked = await contact(BLOCKED);
  assert.deepEqual(
    [blocked.status, blocked.attempts, blocked.claimedAt, blocked.nextAttemptAt],
    ["failed", 4, null, null],
    "relaunch + another failed dial: straight to 'failed' (attempts 4, not reset by the relaunch)",
  );
  await tick();
  assert.equal(tries(BLOCKED), 4, "after the relaunch's failure: never dialled again");
  console.log("  ok (d) relaunch: the 'failed' contact is queued again with attempts 3 (not reset); one more try, then straight to 'failed'");

  // (e) An UNKNOWN outcome never goes through the backoff-and-stop rule: the
  //     call may exist, so the contact is neither queued again (no
  //     next_attempt_at) nor ended as 'failed'. It stays 'calling' and no
  //     later tick dials it.
  await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name) VALUES
    (${UNKNOWN}, ${CAMPAIGN}, ${TENANT}, ${UNKNOWN_NUMBER}, 'Mock Unknown')`);
  const unknownTick = await tick();
  assert.ok(lastClaimed.includes(UNKNOWN), "(e) the new contact is claimed");
  assert.equal(unknownTick.failed, 1, "(e) counted as failed: we cannot say the call was placed");
  assert.equal(tries(UNKNOWN), 1, "(e) one dial try");
  const assertKept = async (what: string) => {
    const c = await contact(UNKNOWN);
    assert.deepEqual(
      [c.status, c.attempts, c.callState, c.nextAttemptAt],
      ["calling", 1, "dialing", null],
      `${what}: still 'calling' / 'dialing', 1 attempt, no next_attempt_at (not queued, not 'failed')`,
    );
  };
  await assertKept("(e) after the unknown outcome");
  for (let i = 0; i < 3; i++) {
    await tick();
    assert.ok(!lastClaimed.includes(UNKNOWN), "(e) a later tick does not claim it");
  }
  assert.equal(tries(UNKNOWN), 1, "(e) never dialled again");
  await assertKept("(e) three ticks later");
  console.log("  ok (e) unknown outcome: outside the rule: stays 'calling', no next_attempt_at, not 'failed', 1 try after 4 ticks");

  assert.equal(g.__campgateDials!.length, 0, "the dial module was never reached");
  assert.deepEqual(network, [], "no network attempt");
  console.log("ALL CAMPAIGN DIAL FAILURE DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
