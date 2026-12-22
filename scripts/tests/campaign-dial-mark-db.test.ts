// The dispatcher's order around ONE call, through the REAL dispatchDueJobs
// (CAMPAIGN_DISPATCH "on" through its injectable deps) and the REAL claim
// against a THROWAWAY Postgres. The dialer is injected: it records the call
// and never reaches a provider. The rule proven here:
//   a contact is marked 'calling' BEFORE its call is placed, and a contact
//   whose call was placed is never put back in the queue.
//   (a) the call is placed, then the writes that follow it fail → not queued
//       again, never dialled a second time;
//   (b) the dial throws → queued again, `failed` counted, campaign_dial_failed
//       written, dialled at a later tick (presence control of the requeue);
//   (c) the row left 'claimed' between the claim and the dial → not dialled;
//   (d) a result landing right after the dial is never overwritten;
//   (e) a normal tick: 'calling' / 'dialing', dialed 1, event campaign_dial;
//   (f) the dial's outcome is UNKNOWN (the request was sent, then a timeout
//       or a lost connection: the phone may be ringing) → never queued again
//       by itself: it stays 'calling', and no later tick dials it.
// Run with:  bash scripts/campaign-dial-mark-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.DIAL_MARK_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-dial-mark-db (run bash scripts/campaign-dial-mark-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-dial-mark-db.sh");
process.env.DATABASE_URL = url;
delete process.env.CAMPAIGN_DISPATCH;

// No network: set BEFORE any app module is imported. Every attempt is kept
// and fails the suite at the end (a caller may swallow the throw).
const networkAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  const target = typeof input === "string" ? input : input instanceof URL ? input.href : String((input as { url?: string })?.url ?? input);
  networkAttempts.push(target);
  throw new Error(`network blocked in campaign-dial-mark-db: ${target}`);
}) as typeof fetch;

type G = { __campgateDials?: Array<Record<string, unknown>> };
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT = id(0xb1);
const CAMPAIGN = id(0xc1); // running, 24/7 UTC, concurrency 5, no stored caller id
const ALICE = id(0xe1);
const BOB = id(0xe2);

type DialOpts = { phoneNumber: string; fromNumber?: string; roomName: string; campaignId: string; contactId: string; userId: string };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };
  const contact = async (contactId: string) =>
    (await rows(sql`SELECT status, call_state, call_state_at, claimed_at, attempts FROM campaign_contacts WHERE id = ${contactId}`))[0];
  const eventsOf = async (event: string) =>
    rows(sql`SELECT user_id, metadata FROM events WHERE event = ${event} ORDER BY created_at`);

  /** Fresh rows for one case: one tenant, one running campaign, the given contacts (all due). */
  async function seed(contacts: Array<[string, string, string]>) {
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`DELETE FROM app_settings`);
    await db.execute(sql`DELETE FROM users`); // cascades to campaigns and contacts
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${TENANT}, 'tenant@example.test', 'x', 'user', 'global', true)`);
    const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window) VALUES
      (${CAMPAIGN}, ${TENANT}, 'Mock Dial Mark Campaign', 'running', '', 5, ${open}::jsonb)`);
    let n = 0;
    for (const [contactId, phone, name] of contacts) {
      // Distinct created_at: the claim orders by it.
      await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, contact_name, created_at) VALUES
        (${contactId}, ${CAMPAIGN}, ${TENANT}, ${phone}, ${name}, now() + (${n++} || ' seconds')::interval)`);
    }
    g.__campgateDials = [];
    dials.length = 0;
  }

  // The injected dialer: records every "call" (the count per contact is the
  // proof), then runs the case's own step. It NEVER reaches a provider.
  const dials: Array<DialOpts & { statusAtDial: string }> = [];
  const dialsOf = (contactId: string) => dials.filter((x) => x.contactId === contactId);
  const deps = (
    afterDial: (o: DialOpts) => Promise<void> = async () => {},
    afterClaim: (jobs: Awaited<ReturnType<typeof claimCampaignJobs>>) => Promise<void> = async () => {},
  ) => ({
    env: { CAMPAIGN_DISPATCH: "on" },
    claim: (async (...a: Parameters<typeof claimCampaignJobs>) => {
      const jobs = await claimCampaignJobs(...a);
      await afterClaim(jobs);
      return jobs;
    }) as typeof claimCampaignJobs,
    dial: (async (o: DialOpts) => {
      // What the row says at the instant the call is placed.
      const statusAtDial = String((await contact(o.contactId))?.status);
      dials.push({ ...o, statusAtDial });
      await afterDial(o);
      return { roomName: o.roomName, participantId: "PA_mock" };
    }) as never,
    salesTrialGate: async () => null,
    expiredGate: async () => false,
  });

  // ── (a) The call is placed, then the writes that follow it fail ──────────
  // How the failure is forced, with the real code: once the "call" is
  // recorded, the injected dialer itself creates two triggers, so that EVERY
  // write the dispatcher can make next for this call fails:
  //   - campaign_contacts: an UPDATE that sets status 'calling' on this
  //     contact raises (the old order marked the contact AFTER the dial);
  //   - events: the INSERT of `campaign_dial` raises (the write that follows
  //     the dial once the mark is made BEFORE it).
  // Neither trigger touches the requeue (status 'queued'), so the old order
  // shows its real outcome: the placed call's contact goes back to 'queued'
  // and the next tick dials the same person again. Whatever the order of the
  // loop, the rule is the same: one placed call, never queued again.
  await seed([[ALICE, "+15550109001", "Mock Alice"]]);
  const breakWritesAfterDial = async (o: DialOpts) => {
    if (dialsOf(o.contactId).length > 1) return; // already installed
    await db.execute(sql.raw(`
      CREATE OR REPLACE FUNCTION dial_mark_test_fail() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'dial-mark test: write after the dial refused'; END $$ LANGUAGE plpgsql`));
    await db.execute(sql.raw(`
      CREATE TRIGGER dial_mark_test_contact BEFORE UPDATE ON campaign_contacts FOR EACH ROW
      WHEN (NEW.status = 'calling' AND NEW.id = '${o.contactId}'::uuid) EXECUTE FUNCTION dial_mark_test_fail()`));
    await db.execute(sql.raw(`
      CREATE TRIGGER dial_mark_test_event BEFORE INSERT ON events FOR EACH ROW
      WHEN (NEW.event = 'campaign_dial') EXECUTE FUNCTION dial_mark_test_fail()`));
  };
  const dropTriggers = async () => {
    await db.execute(sql.raw(`DROP TRIGGER IF EXISTS dial_mark_test_contact ON campaign_contacts`));
    await db.execute(sql.raw(`DROP TRIGGER IF EXISTS dial_mark_test_event ON events`));
    await db.execute(sql.raw(`DROP FUNCTION IF EXISTS dial_mark_test_fail()`));
  };
  try {
    const first = await dispatchDueJobs(10, "cron", deps(breakWritesAfterDial));
    assert.equal(dialsOf(ALICE).length, 1, "(a) the call is placed once");
    // Presence control: the failure really happened (the event's insert was refused).
    assert.equal((await rows(sql`SELECT 1 FROM pg_trigger WHERE tgname = 'dial_mark_test_event'`)).length, 1, "(a) the triggers are installed");
    assert.equal((await eventsOf("campaign_dial")).length, 0, "(a) the write after the dial did fail (no campaign_dial row)");
    const afterFirst = await contact(ALICE);
    assert.notEqual(afterFirst.status, "queued", "(a) a contact whose call was placed is NOT put back in the queue");
    assert.equal(afterFirst.status, "calling", "(a) it stays 'calling' until its result arrives");
    assert.deepEqual(first, { claimed: 1, dialed: 1, failed: 0 }, "(a) the placed call is counted as dialed, not failed");
    assert.equal((await eventsOf("campaign_dial_failed")).length, 0, "(a) no dial failure is reported for a placed call");
    // The next ticks never dial the same person again.
    await dispatchDueJobs(10, "cron", deps(breakWritesAfterDial));
    await dispatchDueJobs(10, "cron", deps(breakWritesAfterDial));
    assert.equal(dialsOf(ALICE).length, 1, "(a) later ticks do not dial the same contact again");
    assert.equal((await contact(ALICE)).status, "calling");
  } finally {
    await dropTriggers();
  }
  console.log("  ok (a) call placed, then the following writes fail: still 'calling', dialed 1 / failed 0, 1 dial after 3 ticks");

  // ── (b) The dial throws: the ONLY case that re-queues (presence control) ─
  await seed([[ALICE, "+15550109001", "Mock Alice"]]);
  const refuse = async () => {
    throw new Error("mock dial refused");
  };
  const thrown = await dispatchDueJobs(10, "cron", deps(refuse));
  assert.deepEqual(thrown, { claimed: 1, dialed: 0, failed: 1 }, "(b) a dial that throws is counted as failed");
  const requeued = await contact(ALICE);
  assert.equal(requeued.status, "queued", "(b) no call was placed: back in the queue");
  assert.equal(requeued.call_state, "", "(b) the 'dialing' state is cleared");
  const failedEvents = await eventsOf("campaign_dial_failed");
  assert.equal(failedEvents.length, 1, "(b) one campaign_dial_failed event");
  assert.equal(failedEvents[0].user_id, TENANT);
  assert.deepEqual(failedEvents[0].metadata, { campaignId: CAMPAIGN, contactId: ALICE }, "(b) the event's metadata, unchanged");
  assert.equal((await eventsOf("campaign_dial")).length, 0, "(b) no campaign_dial for a call that was not placed");
  // A later tick dials it. Any delay the requeue may set is cleared first:
  // this case proves the contact is dialable again, not when.
  await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = NULL WHERE id = ${ALICE}`);
  const retried = await dispatchDueJobs(10, "cron", deps());
  assert.deepEqual(retried, { claimed: 1, dialed: 1, failed: 0 }, "(b) the re-queued contact is dialled at a later tick");
  assert.equal(dialsOf(ALICE).length, 2, "(b) two attempts: the refused one and the placed one");
  assert.equal((await contact(ALICE)).status, "calling");
  console.log("  ok (b) dial throws: queued again, failed 1, campaign_dial_failed written; dialled at a later tick");

  // ── (c) The row is no longer 'claimed' when its turn comes: not dialled ──
  // Alice's row changes between the claim and the dial (here: skipped, from
  // inside the injected claim wrapper). Bob, claimed in the same batch, is
  // dialled as usual, whichever of the two comes first in the batch.
  await seed([
    [ALICE, "+15550109001", "Mock Alice"],
    [BOB, "+15550109002", "Mock Bob"],
  ]);
  const changed = await dispatchDueJobs(
    10,
    "cron",
    deps(undefined, async (jobs) => {
      assert.deepEqual(jobs.map((j) => j.contactId).sort(), [ALICE, BOB], "(c) both claimed in one batch");
      await db.execute(sql`UPDATE campaign_contacts SET status = 'skipped' WHERE id = ${ALICE}`);
    }),
  );
  assert.equal(dialsOf(ALICE).length, 0, "(c) a contact that is no longer 'claimed' is NOT dialled");
  assert.equal((await contact(ALICE)).status, "skipped", "(c) its status is left as the other writer set it");
  assert.equal(dialsOf(BOB).length, 1, "(c) the next contact of the batch is dialled");
  assert.equal((await contact(BOB)).status, "calling");
  assert.deepEqual(changed, { claimed: 2, dialed: 1, failed: 0 }, "(c) nothing counted as dialed or failed for the changed row");
  const cEvents = await eventsOf("campaign_dial");
  assert.deepEqual(cEvents.map((e) => (e.metadata as { contactId: string }).contactId), [BOB], "(c) campaign_dial for Bob only");
  assert.equal((await eventsOf("campaign_dial_failed")).length, 0);
  console.log("  ok (c) row changed between the claim and the dial: not dialled, status kept; the next contact dialled");

  // ── (d) A result landing right after the dial is never overwritten ───────
  // The worker's result (POST /api/agent/campaign-result) can arrive before
  // the dispatcher's next statement: simulated from inside the injected
  // dialer with the terminal values that route writes.
  await seed([[ALICE, "+15550109001", "Mock Alice"]]);
  const fastResult = await dispatchDueJobs(
    10,
    "cron",
    deps(async (o) => {
      await db.execute(sql`UPDATE campaign_contacts SET status = 'completed', claimed_at = NULL, call_state = 'ended', call_state_at = now()
        WHERE id = ${o.contactId}`);
    }),
  );
  assert.equal(dialsOf(ALICE).length, 1);
  const done = await contact(ALICE);
  assert.equal(done.status, "completed", "(d) the final status is NOT overwritten with 'calling'");
  assert.equal(done.call_state, "ended", "(d) nor the call state with 'dialing'");
  assert.deepEqual(fastResult, { claimed: 1, dialed: 1, failed: 0 });
  await dispatchDueJobs(10, "cron", deps());
  assert.equal(dialsOf(ALICE).length, 1, "(d) a completed contact is not dialled again");
  console.log("  ok (d) a result written during the dial stays: 'completed' / 'ended', not 'calling'");

  // ── (e) A normal tick ────────────────────────────────────────────────────
  await seed([[ALICE, "+15550109001", "Mock Alice"]]);
  const normal = await dispatchDueJobs(10, "cron", deps());
  assert.deepEqual(normal, { claimed: 1, dialed: 1, failed: 0 }, "(e) result shape and counts");
  assert.equal(dials.length, 1);
  const { statusAtDial, ...placed } = dials[0];
  assert.deepEqual(
    placed,
    { phoneNumber: "+15550109001", fromNumber: undefined, roomName: `campaign__${CAMPAIGN}__${ALICE}__1`, campaignId: CAMPAIGN, contactId: ALICE, userId: TENANT },
    "(e) the dial's arguments, the room name in the format the worker parses",
  );
  assert.equal(statusAtDial, "calling", "(e) the contact is already 'calling' when its call is placed");
  const calling = await contact(ALICE);
  assert.equal(calling.status, "calling");
  assert.equal(calling.call_state, "dialing");
  assert.ok(calling.call_state_at !== null, "(e) call_state_at set");
  assert.equal(calling.attempts, 1);
  const dialEvents = await eventsOf("campaign_dial");
  assert.equal(dialEvents.length, 1, "(e) one campaign_dial event");
  assert.equal(dialEvents[0].user_id, TENANT);
  assert.deepEqual(dialEvents[0].metadata, { campaignId: CAMPAIGN, contactId: ALICE, attempt: 1 }, "(e) the event's metadata, unchanged");
  assert.equal((await eventsOf("campaign_dial_failed")).length, 0);
  console.log("  ok (e) normal tick: 'calling' / 'dialing' before the dial, dialed 1, campaign_dial written");

  // ── (f) Unknown outcome: the request left, no answer came back ───────────
  // The dialer marks its error the way lib/campaigns/dial.ts does once the
  // request that places the call has been sent and no clear refusal came
  // back. The call may be ringing: queuing the contact again would call the
  // same person twice.
  await seed([[ALICE, "+15550109001", "Mock Alice"]]);
  const lostAnswer = async () => {
    throw Object.assign(new Error("mock: the request timed out"), { dialOutcome: "unknown" });
  };
  const unknown = await dispatchDueJobs(10, "cron", deps(lostAnswer));
  assert.deepEqual(unknown, { claimed: 1, dialed: 0, failed: 1 }, "(f) counted as failed: we cannot say it was placed");
  const kept = await contact(ALICE);
  assert.equal(kept.status, "calling", "(f) an unknown outcome is NOT put back in the queue");
  assert.equal(kept.call_state, "dialing", "(f) the mark is kept as it was");
  const unknownEvents = await eventsOf("campaign_dial_failed");
  assert.equal(unknownEvents.length, 1, "(f) one campaign_dial_failed event");
  assert.deepEqual(
    unknownEvents[0].metadata,
    { campaignId: CAMPAIGN, contactId: ALICE, outcome: "unknown" },
    "(f) the event says the outcome is unknown",
  );
  assert.equal((await eventsOf("campaign_dial")).length, 0, "(f) not reported as a placed call either");
  await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = NULL WHERE id = ${ALICE}`);
  await dispatchDueJobs(10, "cron", deps());
  await dispatchDueJobs(10, "cron", deps());
  assert.equal(dialsOf(ALICE).length, 1, "(f) later ticks never dial that contact again");
  assert.equal((await contact(ALICE)).status, "calling");
  console.log("  ok (f) unknown dial outcome: stays 'calling', failed 1, never dialled again over 3 ticks");

  assert.equal(g.__campgateDials!.length, 0, "the dial module was never reached");
  assert.deepEqual(networkAttempts, [], "no network attempt");
  console.log("ALL CAMPAIGN DIAL MARK DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
