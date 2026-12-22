// A contact left in 'calling' with no result (the web process died between
// the mark and the dial, an unknown dial outcome with no call, a worker that
// crashed, a result post that failed after its retries, a test call whose
// result never came) is RELEASED as 'failed' by the cron tick, and a running
// campaign with nothing left is COMPLETED, through the REAL release module
// (lib/campaigns/release.ts), the REAL cron route, the REAL dispatchDueJobs
// and the REAL claimCampaignJobs against a THROWAWAY Postgres. The dial is a
// test double twice over: the module hooks
// (scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs) swap
// @/lib/campaigns/dial, and the dispatcher gets an injected dialer.
// Nothing ever reaches a provider.
//
// The rules:
//   - 'calling' for more than 90 minutes, WHATEVER its call state ('ended'
//     included: no shorter delay) → 'failed', whatever the campaign's status,
//     NEVER 'queued';
//     nothing for the customer but the contact's own status: no
//     campaign_call_done, no campaign_calls row; ONE admin-only
//     campaign_contact_released event per pass, with no account;
//   - a running campaign with at least one contact that is NOT a test call
//     and no contact at all queued, claimed or calling → 'completed' (a
//     contact queued for later counts as left; a test call in progress too);
//   - both WRITE only when CAMPAIGN_DISPATCH is on. In off and dry the cron
//     tick only COUNTS (what it would release, what it would complete):
//     no row changes, no event, one log line with the two totals;
//   - the dispatcher's requeue and unclaim leave a row alone when something
//     else changed it since the claim / the mark.
//
// Every case seeds its own rows and runs on its own: a failing case never
// hides the next ones. Timestamps are relative to the DATABASE's now().
//
// Run with:  bash scripts/campaign-release-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CAMPAIGN_RELEASE_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-release-db (run bash scripts/campaign-release-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaign-release-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
delete process.env.CAMPAIGN_DISPATCH;
delete process.env.CAMPAIGN_CAPTURE;

// Nothing leaves the process: every fetch is recorded and refused, BEFORE any
// app module is imported. The suite fails at the end on any attempt.
const network: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;

// A release that waits on a row lock (it must skip locked rows instead) would
// hang its case for ever: every case that runs a pass against a held lock
// races it against LOCK_WAIT_MS, and the whole suite ends after SUITE_MAX_MS
// whatever happens.
const LOCK_WAIT_MS = 20_000;
const SUITE_MAX_MS = 10 * 60_000;
setTimeout(() => {
  console.error(`campaign-release-db: not finished after ${SUITE_MAX_MS / 60_000} minutes, giving up`);
  process.exit(1);
}, SUITE_MAX_MS).unref();
function within<T>(what: string, p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: still waiting after ${LOCK_WAIT_MS / 1000} s (a release must skip locked rows, never wait on them)`)), LOCK_WAIT_MS);
  });
  // The pass that lost the race may still reject later (its transaction is rolled back): not an unhandled rejection.
  p.catch(() => {});
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

type G = {
  __campgateDials?: Array<Record<string, unknown>>;
  __campgateSession?: { user: { id: string; email?: string } } | null;
};
const g = globalThis as G;

// The module under test, loaded by a non-literal path: before the fix the
// file does not exist, and every case that needs it must fail on its own
// instead of the whole suite dying on the import.
interface ReleaseSummary {
  released: number;
  completed: number;
  limitReached: boolean;
}
interface ReleasedContact {
  contactId: string;
  campaignId: string;
  userId: string;
  lastState: string;
  stuckMinutes: number;
}
interface Executor {
  execute: (q: never) => Promise<unknown>;
}
interface ReleaseModule {
  STUCK_CALL_RELEASE_MINUTES: number;
  RELEASE_BATCH_LIMIT: number;
  releaseStuckCalls: (executor: Executor) => Promise<ReleasedContact[]>;
  completeFinishedCampaigns: (executor: Executor, opts?: { campaignId?: string }) => Promise<string[]>;
  releaseLogLine: (s: ReleaseSummary) => string | null;
  releaseCountLine: (
    mode: "off" | "dry",
    counts: { wouldRelease: number; wouldComplete: number; testCalls: number; newestDays: number | null; oldestDays: number | null },
  ) => string;
  runCampaignRelease: (deps: {
    mode: "off" | "dry" | "on";
    executor?: Executor;
    log?: (line: string) => void;
    logError?: (...args: unknown[]) => void;
    writeEvent?: (ev: { source: string; event: string; message: string; metadata?: Record<string, unknown> }) => Promise<void>;
  }) => Promise<ReleaseSummary | ReleaseCount>;
}
/** What a pass returns in off and dry: totals only (null = the count failed). */
interface ReleaseCount {
  mode: "off" | "dry";
  wouldRelease: number | null;
  wouldComplete: number | null;
}
const RELEASE_MODULE = ["..", "..", "lib", "campaigns", "release"].join("/");

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT = id(0xb1); // paying account
const OTHER = id(0xb2); // a second account (the trial gate double refuses it)
const CAMP = (n: number) => id(0xc00 + n);
const CONTACT = (n: number) => id(0xd00 + n);
const NUMBER = (n: number) => `+1555010${String(9000 + n)}`;
const OPEN_HOURS = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");
  const loaded: ReleaseModule | null = await import(RELEASE_MODULE).then(
    (m) => m as ReleaseModule,
    () => null,
  );
  const release = (): ReleaseModule => {
    assert.ok(loaded, "lib/campaigns/release.ts does not exist yet");
    return loaded;
  };

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };

  // ── Fixtures ──────────────────────────────────────────────────────────
  const reset = async () => {
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`DELETE FROM app_settings`);
    await db.execute(sql`DELETE FROM users`); // cascades to campaigns, contacts and calls
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${TENANT}, 'tenant@example.test', 'x', 'user', 'global', true),
      (${OTHER}, 'other@example.test', 'x', 'user', 'global', true)`);
    g.__campgateDials = [];
    g.__campgateSession = null;
  };
  const campaign = async (n: number, status: string, o: { concurrency?: number; retryRules?: unknown; userId?: string } = {}) => {
    const retry = JSON.stringify(o.retryRules ?? { maxAttempts: 1, retryOn: [], backoffMinutes: 30 });
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window, retry_rules) VALUES
      (${CAMP(n)}, ${o.userId ?? TENANT}, ${`Mock Campaign ${n}`}, ${status}, '', ${o.concurrency ?? 5}, ${OPEN_HOURS}::jsonb, ${retry}::jsonb)`);
    return CAMP(n);
  };
  /** Minutes are AGO (before the database's now()), except nextInMin (ahead). null = SQL NULL. */
  const contact = async (
    n: number,
    campaignId: string,
    o: {
      status?: string;
      callState?: string;
      stateAgoMin?: number | null;
      createdAgoMin?: number;
      claimedAgoMin?: number | null;
      nextInMin?: number | null;
      attempts?: number;
      vars?: Record<string, string>;
      userId?: string;
    } = {},
  ) => {
    const ago = (m: number | null | undefined) =>
      m === null || m === undefined ? sql`NULL` : sql`now() - make_interval(mins => ${m}::int)`;
    await db.execute(sql`INSERT INTO campaign_contacts
      (id, campaign_id, user_id, phone_number, contact_name, vars, status, attempts, call_state, call_state_at, created_at, claimed_at, next_attempt_at)
      VALUES (${CONTACT(n)}, ${campaignId}, ${o.userId ?? TENANT}, ${NUMBER(n)}, ${`Mock Contact ${n}`}, ${JSON.stringify(o.vars ?? {})}::jsonb,
        ${o.status ?? "queued"}, ${o.attempts ?? 0}, ${o.callState ?? ""}, ${ago(o.stateAgoMin)}, ${ago(o.createdAgoMin ?? 0)},
        ${ago(o.claimedAgoMin)}, ${o.nextInMin === null || o.nextInMin === undefined ? sql`NULL` : sql`now() + make_interval(mins => ${o.nextInMin}::int)`})`);
    return CONTACT(n);
  };
  /** A contact in a call: 'calling' with a call state and its age in minutes. */
  const calling = (n: number, campaignId: string, callState: string, stateAgoMin: number | null, extra: Parameters<typeof contact>[2] = {}) =>
    contact(n, campaignId, { status: "calling", attempts: 1, callState, stateAgoMin, createdAgoMin: 300, ...extra });

  const read = async (contactId: string) => {
    const [r] = await rows(sql`
      SELECT status, attempts, claimed_at, next_attempt_at, call_state, call_state_at,
        extract(epoch FROM (now() - call_state_at))::float8 AS state_age_s,
        extract(epoch FROM (next_attempt_at - now()))::float8 AS wait_s
      FROM campaign_contacts WHERE id = ${contactId}`);
    assert.ok(r, `contact ${contactId} exists`);
    return {
      status: String(r.status),
      attempts: Number(r.attempts),
      claimedAt: r.claimed_at,
      nextAttemptAt: r.next_attempt_at,
      callState: String(r.call_state),
      stateAgeS: r.state_age_s === null ? null : Number(r.state_age_s),
      waitS: r.wait_s === null ? null : Number(r.wait_s),
    };
  };
  const campaignRow = async (campaignId: string) => {
    const [r] = await rows(sql`SELECT status, completed_at FROM campaigns WHERE id = ${campaignId}`);
    assert.ok(r, `campaign ${campaignId} exists`);
    return { status: String(r.status), completedAt: r.completed_at };
  };
  const doneEvents = (contactId?: string) =>
    rows(sql`SELECT source, user_id, message, metadata FROM events WHERE event = 'campaign_call_done'
      ${contactId ? sql`AND metadata->>'contactId' = ${contactId}` : sql``} ORDER BY created_at`);
  /** The admin-only event of a release pass, oldest first. */
  const releasedEvents = async () =>
    (await rows(sql`SELECT source, level, user_id, message, metadata FROM events WHERE event = 'campaign_contact_released' ORDER BY created_at`)).map((e) => ({
      source: String(e.source),
      level: String(e.level),
      userId: e.user_id,
      message: String(e.message),
      metadata: e.metadata as { released: number; limitReached: boolean; contacts: Array<{ contactId: string; campaignId: string; lastState: string; stuckMinutes: number }> },
    }));
  const eventNames = async () => (await rows(sql`SELECT event FROM events ORDER BY created_at`)).map((e) => String(e.event));
  const RELEASED_MESSAGE = "Campaign contacts released: no result received";
  const callRows = async () => Number((await rows(sql`SELECT count(*)::int AS n FROM campaign_calls`))[0].n);
  /** md5 of every contact row: "untouched" means byte for byte. */
  const fingerprint = async (contactId: string) =>
    String((await rows(sql`SELECT md5(x::text) AS h FROM campaign_contacts x WHERE id = ${contactId}`))[0].h);

  /** One release pass as the cron runs it with CAMPAIGN_DISPATCH on, with its log lines collected. */
  const runRelease = async () => {
    const lines: string[] = [];
    const errors: unknown[][] = [];
    const summary = (await release().runCampaignRelease({ mode: "on", log: (l) => lines.push(l), logError: (...a) => errors.push(a) })) as ReleaseSummary;
    assert.deepEqual(errors, [], "the release logged no error");
    return { summary, lines };
  };
  const assertReleased = async (contactId: string, what: string) => {
    const c = await read(contactId);
    assert.deepEqual(
      [c.status, c.claimedAt, c.nextAttemptAt, c.callState],
      ["failed", null, null, "ended"],
      `${what}: 'failed', no claimed_at, no next_attempt_at, call_state 'ended'`,
    );
    assert.ok(c.stateAgeS !== null && c.stateAgeS < 60, `${what}: call_state_at is now (got ${c.stateAgeS} s ago)`);
  };

  // Injected doubles around the REAL claim, as in campaign-dial-failure-db.
  const dispatcher = (o: {
    dial?: (c: { contactId: string; phoneNumber: string }) => Promise<void>;
    gate?: (userId: string) => Promise<"sales_trial_ended" | null>;
  } = {}) => {
    const tries: Record<string, number> = {};
    let lastClaimed: string[] = [];
    const deps = {
      env: { CAMPAIGN_DISPATCH: "on" },
      claim: (async (...a: Parameters<typeof claimCampaignJobs>) => {
        const jobs = await claimCampaignJobs(...a);
        lastClaimed = jobs.map((j) => j.contactId);
        return jobs;
      }) as typeof claimCampaignJobs,
      dial: (async (c: { roomName: string; contactId: string; phoneNumber: string }) => {
        tries[c.contactId] = (tries[c.contactId] ?? 0) + 1;
        if (o.dial) await o.dial(c);
        return { roomName: c.roomName, participantId: "PA_mock" };
      }) as never,
      salesTrialGate: o.gate ?? (async () => null),
      expiredGate: async () => false,
    };
    return {
      tick: async () => {
        lastClaimed = [];
        const r = await dispatchDueJobs(10, "cron", deps);
        return { claimed: r.claimed, dialed: r.dialed, failed: r.failed };
      },
      tries: (contactId: string) => tries[contactId] ?? 0,
      claimed: () => lastClaimed,
    };
  };
  const makeDue = (contactId: string) =>
    db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 second' WHERE id = ${contactId}`);

  // ── Runner: every case on its own ─────────────────────────────────────
  const failures: string[] = [];
  const test = async (name: string, fn: () => Promise<void>) => {
    try {
      await reset();
      await fn();
      console.log(`  ok ${name}`);
    } catch (e) {
      failures.push(name);
      console.log(`  FAILED ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  };

  await test("0 constants and the log line: ONE delay of 90 minutes, 200 per pass, counts only", async () => {
    const R = release();
    assert.deepEqual([R.STUCK_CALL_RELEASE_MINUTES, R.RELEASE_BATCH_LIMIT], [90, 200]);
    assert.ok(!("ENDED_CALL_RELEASE_MINUTES" in R), "no shorter delay for a contact reported 'ended'");
    assert.equal(R.releaseLogLine({ released: 0, completed: 0, limitReached: false }), null, "nothing happened: no line");
    assert.equal(R.releaseLogLine({ released: 3, completed: 0, limitReached: false }), "[campaign-release] released 3, completed 0");
    assert.equal(R.releaseLogLine({ released: 0, completed: 2, limitReached: false }), "[campaign-release] released 0, completed 2");
    assert.equal(
      R.releaseLogLine({ released: 200, completed: 1, limitReached: true }),
      "[campaign-release] released 200, completed 1 (limit of 200 reached, more may remain)",
    );
    // Off and dry: always a line, zeros included (silence must never read as zero).
    assert.equal(R.releaseCountLine("dry", { wouldRelease: 0, wouldComplete: 0, testCalls: 0, newestDays: null, oldestDays: null }), "[campaign-release] dry: would release 0, would complete 0");
    // With something to release, the line says what it is: how many are test
    // calls, and the age in whole days of the most recent and of the oldest.
    assert.equal(
      R.releaseCountLine("off", { wouldRelease: 233, wouldComplete: 2, testCalls: 2, newestDays: 3, oldestDays: 41 }),
      "[campaign-release] off: would release 233 (2 test calls; newest 3 d, oldest 41 d), would complete 2",
    );
    assert.equal(
      R.releaseCountLine("dry", { wouldRelease: 1, wouldComplete: 0, testCalls: 1, newestDays: 0, oldestDays: 0 }),
      "[campaign-release] dry: would release 1 (1 test call; newest 0 d, oldest 0 d), would complete 0",
      "one test call: singular",
    );
    assert.equal(
      R.releaseCountLine("dry", { wouldRelease: 0, wouldComplete: 4, testCalls: 0, newestDays: null, oldestDays: null }),
      "[campaign-release] dry: would release 0, would complete 4",
      "nothing to release: no parenthesis",
    );
    assert.equal(
      R.releaseCountLine("dry", { wouldRelease: 2, wouldComplete: 0, testCalls: 1, newestDays: null, oldestDays: null }),
      "[campaign-release] dry: would release 2 (1 test call), would complete 0",
      "an age that was not read is left out, never printed as 0",
    );
    // The WRITING statement, rendered without a database: it orders and
    // reports on the stuck rule's own clock, the text it had before the clock
    // became a shared fragment.
    const { PgDialect } = await import("drizzle-orm/pg-core");
    let written = "";
    await R.releaseStuckCalls({
      execute: async (q) => {
        written = new PgDialect().sqlToQuery(q as never).sql;
        return [];
      },
    });
    assert.match(written, /SELECT s\.id, s\.call_state, coalesce\(s\.call_state_at, s\.created_at\) AS since\s+FROM campaign_contacts s/);
    assert.match(written, /s\.status = 'calling'\s+AND coalesce\(s\.call_state_at, s\.created_at\) < now\(\) - make_interval/);
  });

  await test("1 'calling' / 'dialing' for 91 minutes: 'failed', no campaign_call_done, one admin-only campaign_contact_released, no phone or name", async () => {
    const c = await campaign(1, "running");
    const stuck = await calling(1, c, "dialing", 91, { claimedAgoMin: 91, nextInMin: 5 });
    await contact(2, c); // still queued: the campaign has something left
    const { summary, lines } = await runRelease();
    assert.deepEqual(summary, { released: 1, completed: 0, limitReached: false });
    assert.deepEqual(lines, ["[campaign-release] released 1, completed 0"], "one log line, counts only");
    await assertReleased(stuck, "91 min");
    assert.equal((await doneEvents()).length, 0, "a release writes NO campaign_call_done (nothing in the customer's console)");
    assert.deepEqual(await eventNames(), ["campaign_contact_released"], "exactly one event, the admin-only one");
    const [ev] = await releasedEvents();
    assert.deepEqual([ev.source, ev.level, ev.userId, ev.message], ["web", "info", null, RELEASED_MESSAGE], "source web, level info, NO account, the fixed message");
    const [entry] = ev.metadata.contacts;
    assert.ok(entry.stuckMinutes === 91 || entry.stuckMinutes === 92, `stuckMinutes about 91 (got ${String(entry.stuckMinutes)})`);
    assert.deepEqual(
      { ...ev.metadata, contacts: [{ ...entry, stuckMinutes: 91 }] },
      { released: 1, limitReached: false, contacts: [{ contactId: stuck, campaignId: c, lastState: "dialing", stuckMinutes: 91 }] },
      "ids and counts only",
    );
    const stored = JSON.stringify([ev.message, ev.metadata]);
    assert.ok(!stored.includes(NUMBER(1)) && !/\+\d{7,}/.test(stored), "no phone number in the event");
    assert.ok(!/Mock/.test(stored), "no contact or campaign name in the event");
    assert.equal(await callRows(), 0, "no campaign_calls row");
    assert.equal((await campaignRow(c)).status, "running", "the campaign still has a queued contact");
  });

  await test("2 presence: 'dialing' for 89 minutes and 'in_call' for 61 minutes are untouched", async () => {
    const c = await campaign(1, "running");
    const young = await calling(1, c, "dialing", 89);
    const inCall = await calling(2, c, "in_call", 61);
    const before = [await fingerprint(young), await fingerprint(inCall)];
    const { summary, lines } = await runRelease();
    assert.deepEqual(summary, { released: 0, completed: 0, limitReached: false });
    assert.deepEqual(lines, [], "nothing happened: no log line");
    assert.deepEqual([await fingerprint(young), await fingerprint(inCall)], before, "both rows byte for byte");
    assert.deepEqual(await eventNames(), [], "no event at all");
  });

  await test("3 one delay whatever the call state: 'ended' for 11 minutes is UNTOUCHED; 'ended' for 91 minutes is 'failed'", async () => {
    const c = await campaign(1, "running");
    const recent = await calling(1, c, "ended", 11);
    const old = await calling(2, c, "ended", 91);
    const before = await fingerprint(recent);
    const { summary } = await runRelease();
    assert.equal(summary.released, 1);
    await assertReleased(old, "ended 91 min");
    assert.equal(await fingerprint(recent), before, "ended 11 min: byte for byte");
    const [ev] = await releasedEvents();
    assert.deepEqual(ev.metadata.contacts.map((k) => [k.contactId, k.lastState]), [[old, "ended"]], "only the old one; 'ended' is kept as information");
    assert.equal((await doneEvents()).length, 0);
  });

  await test("4 test call (no call_state, no call_state_at): created 91 minutes ago 'failed'; created 5 minutes ago untouched", async () => {
    const c = await campaign(1, "draft");
    const shape = { status: "calling", attempts: 1, callState: "", stateAgoMin: null, vars: { __test: "true" } };
    const old = await contact(1, c, { ...shape, createdAgoMin: 91 });
    const recent = await contact(2, c, { ...shape, createdAgoMin: 5 });
    const before = await fingerprint(recent);
    const { summary } = await runRelease();
    assert.equal(summary.released, 1);
    await assertReleased(old, "test call 91 min");
    assert.equal(await fingerprint(recent), before, "test call 5 min: byte for byte");
    const [ev] = await releasedEvents();
    assert.deepEqual(ev.metadata.contacts.map((k) => [k.contactId, k.lastState]), [[old, ""]], "only the old one, no last state");
    assert.equal((await doneEvents()).length, 0);
  });

  await test("5 never queued again: retry rule on 'failed' with attempts left, three further ticks dial it 0 times", async () => {
    const c = await campaign(1, "running", { retryRules: { maxAttempts: 3, retryOn: ["failed", "no_answer"], backoffMinutes: 1 } });
    const stuck = await calling(1, c, "dialing", 91);
    const live = await calling(2, c, "in_call", 3); // keeps the campaign running
    const { summary } = await runRelease();
    assert.equal(summary.released, 1);
    const released = await read(stuck);
    assert.deepEqual([released.status, released.attempts, released.nextAttemptAt], ["failed", 1, null], "'failed', never 'queued', attempts untouched");
    assert.equal((await campaignRow(c)).status, "running", "the campaign is still running (one contact in a call)");
    const d = dispatcher();
    for (let i = 0; i < 3; i++) {
      await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 hour' WHERE id = ${stuck} AND next_attempt_at IS NOT NULL`);
      assert.deepEqual(await d.tick(), { claimed: 0, dialed: 0, failed: 0 }, `tick ${i + 1}: nothing claimed or dialled`);
    }
    assert.equal(d.tries(stuck), 0, "the released contact was dialled 0 times");
    assert.equal((await read(stuck)).status, "failed");
    assert.equal((await read(live)).status, "calling");
  });

  await test("6 old 'claimed', 'queued' and 'completed' contacts are untouched by the release", async () => {
    const c = await campaign(1, "running");
    const ids = [
      await contact(1, c, { status: "claimed", attempts: 1, claimedAgoMin: 200, createdAgoMin: 300 }),
      await contact(2, c, { status: "queued", createdAgoMin: 300 }),
      await contact(3, c, { status: "completed", attempts: 1, callState: "ended", stateAgoMin: 200, createdAgoMin: 300 }),
      await contact(4, c, { status: "queued", callState: "ended", stateAgoMin: 200, createdAgoMin: 300, nextInMin: 30 }),
    ];
    const before = await Promise.all(ids.map(fingerprint));
    assert.deepEqual(await release().releaseStuckCalls(db as never), [], "the release statement returns no row");
    assert.deepEqual(await Promise.all(ids.map(fingerprint)), before, "every row byte for byte");
  });

  await test("7 a stuck contact of a paused and of a draft campaign (two accounts) is released in one event; those campaigns keep their status", async () => {
    const paused = await campaign(1, "paused");
    const draft = await campaign(2, "draft", { userId: OTHER }); // a second account: one pass, one event, two tenants
    const a = await calling(1, paused, "ringing", 120);
    const b = await calling(2, draft, "", null, { createdAgoMin: 110, userId: OTHER });
    const { summary, lines } = await runRelease();
    assert.deepEqual(summary, { released: 2, completed: 0, limitReached: false });
    assert.deepEqual(lines, ["[campaign-release] released 2, completed 0"]);
    await assertReleased(a, "paused campaign");
    await assertReleased(b, "draft campaign");
    assert.deepEqual([(await campaignRow(paused)).status, (await campaignRow(draft)).status], ["paused", "draft"]);
    assert.deepEqual([(await campaignRow(paused)).completedAt, (await campaignRow(draft)).completedAt], [null, null]);
    const events = await releasedEvents();
    assert.equal(events.length, 1, "ONE event for the pass, whatever the number of accounts");
    assert.deepEqual([events[0].userId, events[0].metadata.released, events[0].metadata.limitReached], [null, 2, false]);
    assert.deepEqual(
      events[0].metadata.contacts.map((k) => [k.contactId, k.campaignId, k.lastState]),
      [[a, paused, "ringing"], [b, draft, ""]],
      "both contacts, oldest first",
    );
    assert.equal((await doneEvents()).length, 0);
  });

  await test("8 a second run releases nothing and writes no second event; no campaign_calls row", async () => {
    const c = await campaign(1, "paused");
    const stuck = await calling(1, c, "dialing", 91);
    assert.equal((await runRelease()).summary.released, 1);
    const after = await fingerprint(stuck);
    const second = await runRelease();
    assert.deepEqual(second.summary, { released: 0, completed: 0, limitReached: false });
    assert.deepEqual(second.lines, [], "second run: no log line");
    assert.deepEqual(await release().releaseStuckCalls(db as never), [], "the statement itself: 0 rows");
    assert.equal(await fingerprint(stuck), after, "second run: the row is not written again");
    assert.deepEqual(await eventNames(), ["campaign_contact_released"], "still exactly one event: a pass with nothing to release writes none");
    assert.equal(await callRows(), 0, "no campaign_calls row");
  });

  await test("9 completion: last contact released / only final contacts → completed; queued for later, empty, paused → unchanged", async () => {
    const lastReleased = await campaign(1, "running");
    await contact(10, lastReleased, { status: "completed", attempts: 1, callState: "ended", stateAgoMin: 200, createdAgoMin: 300 });
    await calling(11, lastReleased, "dialing", 91);
    const later = await campaign(2, "running");
    await contact(20, later, { status: "failed", attempts: 3, createdAgoMin: 300 });
    await contact(21, later, { status: "queued", attempts: 1, createdAgoMin: 300, nextInMin: 600 });
    const finalOnly = await campaign(3, "running");
    await contact(30, finalOnly, { status: "failed", attempts: 3, createdAgoMin: 300 });
    await contact(31, finalOnly, { status: "no_answer", attempts: 1, createdAgoMin: 300 });
    const empty = await campaign(4, "running");
    const paused = await campaign(5, "paused");
    await contact(50, paused, { status: "failed", attempts: 3, createdAgoMin: 300 });
    const claimedLeft = await campaign(6, "running");
    await contact(60, claimedLeft, { status: "claimed", attempts: 1, claimedAgoMin: 1, createdAgoMin: 300 });

    const { summary, lines } = await runRelease();
    assert.deepEqual(summary, { released: 1, completed: 2, limitReached: false });
    assert.deepEqual(lines, ["[campaign-release] released 1, completed 2"]);
    for (const [what, cid] of [["last 'calling' contact released", lastReleased], ["only final contacts, no result ever", finalOnly]] as const) {
      const row = await campaignRow(cid);
      assert.equal(row.status, "completed", `${what}: completed`);
      assert.notEqual(row.completedAt, null, `${what}: completed_at set`);
    }
    assert.deepEqual(await campaignRow(later), { status: "running", completedAt: null }, "a contact queued with a future next_attempt_at counts as left");
    assert.deepEqual(await campaignRow(empty), { status: "running", completedAt: null }, "zero contacts: stays running");
    assert.deepEqual(await campaignRow(paused), { status: "paused", completedAt: null }, "paused with nothing left: stays paused");
    assert.deepEqual(await campaignRow(claimedLeft), { status: "running", completedAt: null }, "a claimed contact counts as left");
    assert.deepEqual(await eventNames(), ["campaign_contact_released"], "the completion is silent: no event of its own");
  });

  await test("9b completion scoped to one campaign leaves the other finished campaign alone", async () => {
    const a = await campaign(1, "running");
    await contact(10, a, { status: "failed", attempts: 3 });
    const b = await campaign(2, "running");
    await contact(20, b, { status: "failed", attempts: 3 });
    assert.deepEqual(await release().completeFinishedCampaigns(db as never, { campaignId: a }), [a]);
    assert.deepEqual([(await campaignRow(a)).status, (await campaignRow(b)).status], ["completed", "running"]);
    assert.deepEqual(await release().completeFinishedCampaigns(db as never), [b]);
    assert.deepEqual(await release().completeFinishedCampaigns(db as never), [], "second sweep: nothing");
  });

  // The cron route itself (GET /api/cron/campaign-dispatch): invoked as the
  // analysis and capture DB suites do. Its dialer is the hooks' double
  // (globalThis.__campgateDials), its gates and its claim are the real ones.
  const { GET: CRON } = await import("../../app/api/cron/campaign-dispatch/route");
  const cronTick = async (mode: string | undefined) => {
    if (mode === undefined) delete process.env.CAMPAIGN_DISPATCH;
    else process.env.CAMPAIGN_DISPATCH = mode;
    const lines: string[] = [];
    const realLog = console.log;
    console.log = (...a: unknown[]) => {
      if (typeof a[0] === "string" && a[0].startsWith("[campaign-release]")) lines.push(a.map(String).join(" "));
      realLog(...a);
    };
    try {
      const res = await CRON(new NextRequest("http://localhost/api/cron/campaign-dispatch", { headers: { "x-internal-secret": "mock-internal-secret" } }));
      return { status: res.status, body: (await res.json()) as Record<string, unknown>, lines };
    } finally {
      console.log = realLog;
      delete process.env.CAMPAIGN_DISPATCH;
    }
  };
  /** One line busy with a stuck call, one contact waiting for it, and a finished campaign. */
  const seedCron = async () => {
    const busy = await campaign(1, "running", { concurrency: 1 });
    const stuck = await calling(1, busy, "dialing", 91);
    const waiting = await contact(2, busy, { createdAgoMin: 10 });
    const finished = await campaign(2, "running");
    await contact(20, finished, { status: "failed", attempts: 3, createdAgoMin: 300 });
    return { busy, stuck, waiting, finished };
  };

  /** md5 of every row of one table. */
  const tableMd5 = async (table: string) =>
    String((await rows(sql.raw(`select coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h from "${table}" x`)))[0].h);
  /** Every public table → md5 of its content. */
  const allTables = async () => {
    const names = (await rows(sql`select tablename from pg_tables where schemaname = 'public' order by 1`)).map((r) => String(r.tablename));
    const out: Record<string, string> = {};
    for (const n of names) out[n] = await tableMd5(n);
    return out;
  };
  const changedTables = (x: Record<string, string>, y: Record<string, string>) => Object.keys({ ...x, ...y }).filter((k) => x[k] !== y[k]);

  for (const mode of [undefined, "dry"] as const) {
    await test(`10 cron route, CAMPAIGN_DISPATCH ${mode ?? "unset (off)"}: counts only, NOTHING released, completed, claimed or dialled`, async () => {
      const s = await seedCron();
      const before = await allTables();
      const r = await cronTick(mode);
      const after = await allTables();
      assert.equal(r.status, 200);
      assert.deepEqual(
        Object.keys(r.body).sort(),
        mode === "dry" ? ["claimed", "dialed", "failed", "mode", "ok", "reason", "wouldDial"] : ["claimed", "dialed", "failed", "mode", "ok", "reason"],
        "the response keeps its fields (no new one)",
      );
      assert.deepEqual([r.body.mode, r.body.claimed, r.body.dialed], [mode ?? "off", 0, 0]);
      // Off writes nothing at all; dry writes only the dispatcher's own last tick, as before.
      assert.deepEqual(changedTables(before, after), mode === "dry" ? ["app_settings"] : [], "no contact, no campaign, no event row changes");
      assert.equal((await read(s.stuck)).status, "calling", "the stuck contact is NOT released");
      assert.equal((await campaignRow(s.finished)).status, "running", "the finished campaign is NOT completed");
      assert.deepEqual(await eventNames(), [], "no event");
      assert.equal(g.__campgateDials!.length, 0, "nothing dialled");
      assert.deepEqual(
        r.lines,
        [`[campaign-release] ${mode ?? "off"}: would release 1 (0 test calls; newest 0 d, oldest 0 d), would complete 1`],
        "one log line for the tick: the two totals and what the stuck contact is",
      );
      if (mode === "dry") {
        // Nothing was released: the line is still held, the dry dispatch counts nothing to dial.
        assert.equal((r.body.wouldDial as { contactsDue: number }).contactsDue, 0, "dry: the stuck call still holds the line");
      }
    });
  }

  await test("10 cron route, CAMPAIGN_DISPATCH on: the line freed by the release is claimed and dialled in the same tick", async () => {
    const s = await seedCron();
    const r = await cronTick("on");
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ["claimed", "dialed", "failed", "ok"], "the response keeps its fields (no new one)");
    assert.deepEqual([r.body.claimed, r.body.dialed, r.body.failed], [1, 1, 0]);
    await assertReleased(s.stuck, "the stuck contact");
    assert.equal((await doneEvents()).length, 0, "no campaign_call_done");
    assert.equal((await releasedEvents()).length, 1, "one admin-only event for the tick");
    const waiting = await read(s.waiting);
    assert.deepEqual([waiting.status, waiting.attempts, waiting.callState], ["calling", 1, "dialing"], "the waiting contact took the freed line");
    assert.deepEqual(g.__campgateDials!.map((d) => d.contactId), [s.waiting], "one dial (test double), for the waiting contact");
    assert.equal((await campaignRow(s.finished)).status, "completed");
    assert.equal((await campaignRow(s.busy)).status, "running");
    assert.deepEqual(r.lines, ["[campaign-release] released 1, completed 1"]);
  });

  await test("10b presence: with the stuck call 89 minutes old the same 'on' tick claims and dials nothing", async () => {
    const busy = await campaign(1, "running", { concurrency: 1 });
    const inCall = await calling(1, busy, "dialing", 89);
    const waiting = await contact(2, busy, { createdAgoMin: 10 });
    const r = await cronTick("on");
    assert.deepEqual([r.body.claimed, r.body.dialed], [0, 0]);
    assert.equal((await read(inCall)).status, "calling");
    assert.equal((await read(waiting)).status, "queued");
    assert.equal(g.__campgateDials!.length, 0);
    assert.deepEqual(r.lines, [], "nothing released or completed: no log line");
  });

  // The scenario behind the single delay: the progress route applies a call
  // state by contact id only, so a late 'ended' post from an EARLIER try can
  // land on a contact whose newer call is live. A short delay on 'ended'
  // would release that live call's contact and free its line.
  await test("3b a contact 'calling' with call_state 'ended' written 15 minutes ago is not released and its campaign is not completed", async () => {
    const c = await campaign(1, "running", { concurrency: 1 });
    const live = await calling(1, c, "ended", 15, { attempts: 2 });
    const waiting = await contact(2, c, { createdAgoMin: 10 });
    const alone = await campaign(2, "running");
    const liveAlone = await calling(3, alone, "ended", 15, { attempts: 2 });
    const before = [await fingerprint(live), await fingerprint(liveAlone)];
    const { summary, lines } = await runRelease();
    assert.deepEqual(summary, { released: 0, completed: 0, limitReached: false });
    assert.deepEqual(lines, []);
    assert.deepEqual([await fingerprint(live), await fingerprint(liveAlone)], before, "both rows byte for byte");
    assert.deepEqual(await campaignRow(alone), { status: "running", completedAt: null }, "its campaign is not completed");
    assert.deepEqual(await eventNames(), [], "no event");
    // Its line stays held: an 'on' tick through the cron route claims nothing.
    const r = await cronTick("on");
    assert.deepEqual([r.body.claimed, r.body.dialed], [0, 0], "the line is not freed");
    assert.equal((await read(waiting)).status, "queued");
    assert.equal((await read(live)).status, "calling");
    assert.equal(g.__campgateDials!.length, 0);
  });

  await test("11a guarded requeue: the contact became 'completed' during the dial, then a clear refusal: stays 'completed'", async () => {
    const c = await campaign(1, "running");
    const k = await contact(1, c);
    const d = dispatcher({
      dial: async ({ contactId }) => {
        await db.execute(sql`UPDATE campaign_contacts SET status = 'completed', claimed_at = NULL, call_state = 'ended', call_state_at = now() WHERE id = ${contactId}`);
        throw new Error("mock trunk refusal");
      },
    });
    assert.deepEqual(await d.tick(), { claimed: 1, dialed: 0, failed: 1 });
    const after = await read(k);
    assert.deepEqual([after.status, after.callState, after.nextAttemptAt], ["completed", "ended", null], "not queued again, not 'failed'");
    await d.tick();
    assert.equal(d.tries(k), 1, "never dialled again");
  });

  await test("11b guarded requeue: call_state moved to 'ringing' during the dial, then a clear refusal: not queued", async () => {
    const c = await campaign(1, "running");
    const k = await contact(1, c);
    const d = dispatcher({
      dial: async ({ contactId }) => {
        await db.execute(sql`UPDATE campaign_contacts SET call_state = 'ringing', call_state_at = now() WHERE id = ${contactId}`);
        throw new Error("mock trunk refusal");
      },
    });
    assert.deepEqual(await d.tick(), { claimed: 1, dialed: 0, failed: 1 });
    const after = await read(k);
    assert.deepEqual([after.status, after.callState, after.attempts, after.nextAttemptAt], ["calling", "ringing", 1, null], "a call is ringing: still 'calling'");
    await d.tick();
    assert.equal(d.tries(k), 1, "never dialled again");
  });

  await test("11c presence: a plain clear refusal is queued with its backoff (5, 10 minutes), the third failure is 'failed'", async () => {
    const c = await campaign(1, "running");
    const k = await contact(1, c);
    const d = dispatcher({
      dial: async () => {
        throw new Error("mock trunk refusal");
      },
    });
    const waits = (s: Awaited<ReturnType<typeof read>>, minutes: number, what: string) =>
      assert.ok(s.waitS !== null && s.waitS > (minutes - 1) * 60 && s.waitS < (minutes + 1) * 60, `${what}: about ${minutes} min ahead (got ${s.waitS} s)`);
    assert.deepEqual(await d.tick(), { claimed: 1, dialed: 0, failed: 1 });
    let s = await read(k);
    assert.deepEqual([s.status, s.attempts, s.claimedAt, s.callState], ["queued", 1, null, ""], "failure 1: queued, call state cleared");
    waits(s, 5, "failure 1");
    await makeDue(k);
    await d.tick();
    s = await read(k);
    assert.deepEqual([s.status, s.attempts], ["queued", 2], "failure 2: queued");
    waits(s, 10, "failure 2");
    await makeDue(k);
    await d.tick();
    s = await read(k);
    assert.deepEqual([s.status, s.attempts, s.claimedAt, s.nextAttemptAt], ["failed", 3, null, null], "failure 3: 'failed'");
    assert.equal(d.tries(k), 3);
  });

  await test("12a guarded unclaim: the row became 'failed' before the trial-gate refusal: kept, attempts not given back", async () => {
    const c = await campaign(1, "running", { userId: OTHER });
    const k = await contact(1, c, { userId: OTHER });
    const d = dispatcher({
      gate: async () => {
        await db.execute(sql`UPDATE campaign_contacts SET status = 'failed', claimed_at = NULL WHERE id = ${k}`);
        return "sales_trial_ended";
      },
    });
    assert.deepEqual(await d.tick(), { claimed: 1, dialed: 0, failed: 0 });
    const after = await read(k);
    assert.deepEqual([after.status, after.attempts], ["failed", 1], "still 'failed', the attempt is not given back");
    assert.equal(d.tries(k), 0, "never dialled");
  });

  await test("12b presence: a plain trial-gate refusal un-claims as before: 'queued', attempts back to 0", async () => {
    const c = await campaign(1, "running", { userId: OTHER });
    const k = await contact(1, c, { userId: OTHER });
    const d = dispatcher({ gate: async () => "sales_trial_ended" });
    assert.deepEqual(await d.tick(), { claimed: 1, dialed: 0, failed: 0 });
    const after = await read(k);
    assert.deepEqual([after.status, after.attempts, after.claimedAt, after.nextAttemptAt], ["queued", 0, null, null]);
    assert.equal(d.tries(k), 0, "never dialled");
  });

  // A result that arrives AFTER the release (the late-result rule of
  // app/api/agent/campaign-result/route.ts, proven in campaign-result-late-db):
  // the route writes its campaign_calls row, but the contact is no longer
  // 'calling', so it is not written at all. Even with a retry rule on that
  // outcome and attempts left, the released contact is never queued again and
  // the campaign the sweep completed stays completed.
  await test("13 a late result for a released contact is recorded but never moves it (retry rule: not queued again, the campaign stays completed)", async () => {
    const { POST } = await import("../../app/api/agent/campaign-result/route");
    const c = await campaign(1, "running", { retryRules: { maxAttempts: 3, retryOn: ["no_answer"], backoffMinutes: 30 } });
    const k = await calling(1, c, "ended", 91);
    assert.deepEqual((await runRelease()).summary, { released: 1, completed: 1, limitReached: false });
    assert.equal((await read(k)).status, "failed");
    const post = (outcome: string) =>
      POST(
        new NextRequest("http://localhost/api/agent/campaign-result", {
          method: "POST",
          headers: { "x-internal-secret": "mock-internal-secret", "content-type": "application/json" },
          body: JSON.stringify({ campaignId: c, contactId: k, outcome, transcript: [], durationSeconds: 0 }),
        }),
      );
    const released = await fingerprint(k);
    assert.equal((await post("no_answer")).status, 200);
    assert.equal(await callRows(), 1, "the late result writes its campaign_calls row");
    assert.equal(await fingerprint(k), released, "the released contact is not written at all (not queued again)");
    assert.equal((await read(k)).status, "failed");
    assert.equal((await campaignRow(c)).status, "completed", "the campaign stays completed");
    const d = dispatcher();
    assert.deepEqual(await d.tick(), { claimed: 0, dialed: 0, failed: 0 }, "nothing is dialled again");
    assert.equal((await post("connected")).status, 200);
    assert.equal(await callRows(), 2, "a late 'connected' result is recorded too");
    assert.equal(await fingerprint(k), released, "and does not move the contact either");
    const done = await doneEvents(k);
    assert.equal(done.length, 2, "one campaign_call_done per late result (the release wrote none)");
    assert.ok(done.every((e) => ((typeof e.metadata === "string" ? JSON.parse(e.metadata) : e.metadata) as { late?: unknown }).late === true), "both are marked late");
  });

  await test("14 the limit: 201 stuck contacts → 200 released oldest first, the line says so; the next pass takes the last one", async () => {
    const c = await campaign(1, "paused");
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, status, attempts, call_state, call_state_at, created_at)
      SELECT ${c}, ${TENANT}, '+1555010' || (1000 + n)::text, 'Mock Bulk ' || n, 'calling', 1, 'dialing',
        now() - make_interval(mins => 100 + n), now() - interval '5 hours'
      FROM generate_series(1, 200) AS n`);
    const newest = await calling(1, c, "dialing", 95);
    const first = await runRelease();
    assert.deepEqual(first.summary, { released: 200, completed: 0, limitReached: true });
    assert.deepEqual(first.lines, ["[campaign-release] released 200, completed 0 (limit of 200 reached, more may remain)"]);
    assert.equal((await read(newest)).status, "calling", "oldest first: the newest stuck contact waits for the next pass");
    let passes = await releasedEvents();
    assert.equal(passes.length, 1, "ONE event for the pass, not one per contact");
    assert.deepEqual([passes[0].metadata.released, passes[0].metadata.limitReached, passes[0].metadata.contacts.length], [200, true, 200], "all 200 listed, nothing truncated");
    assert.ok(!("truncated" in passes[0].metadata), "no truncation: every released contact is in the event");
    assert.ok(!passes[0].metadata.contacts.some((k) => k.contactId === newest), "the newest is not in the first pass");
    for (let i = 1; i < 200; i++) assert.ok(passes[0].metadata.contacts[i - 1].stuckMinutes >= passes[0].metadata.contacts[i].stuckMinutes, "oldest first");
    const second = await runRelease();
    assert.deepEqual(second.summary, { released: 1, completed: 0, limitReached: false });
    assert.deepEqual(second.lines, ["[campaign-release] released 1, completed 0"]);
    await assertReleased(newest, "second pass");
    passes = await releasedEvents();
    assert.equal(passes.length, 2, "one event per pass");
    assert.deepEqual([passes[1].metadata.released, passes[1].metadata.limitReached], [1, false]);
    assert.deepEqual(passes[1].metadata.contacts.map((k) => k.contactId), [newest]);
    assert.equal((await doneEvents()).length, 0);
    assert.equal(await callRows(), 0);
  });

  await test("15 the release never rejects: a failing database gives zero counts and an error line with no personal data", async () => {
    const errors: unknown[][] = [];
    const lines: string[] = [];
    const summary = await release().runCampaignRelease({
      mode: "on",
      executor: {
        execute: async () => {
          throw new Error(`mock database down while reading ${NUMBER(1)} of Mock Contact 1`);
        },
      },
      log: (l) => lines.push(l),
      logError: (...a) => errors.push(a),
    });
    assert.deepEqual(summary, { released: 0, completed: 0, limitReached: false });
    assert.deepEqual(lines, [], "nothing happened: no counts line");
    assert.equal(errors.length, 2, "one error line for the release, one for the completion");
    const printed = JSON.stringify(errors.map((a) => a.map(String)));
    assert.ok(!printed.includes(NUMBER(1)) && !/Mock Contact/.test(printed), `no personal data in the error lines: ${printed}`);
  });

  // The release must not reach the customer. Three levels:
  //   - pure: the name is classified "admin" (lib/event-classes.ts), so the
  //     tenant view of any event list drops it (lib/engine-visibility.ts);
  //   - the tenant's REAL events route (GET /api/dashboard/events), signed in
  //     as each of the two tenants whose contacts were released: nothing;
  //   - the campaign live console's REAL query (campaignEventsWhere): the row
  //     is not one of the campaign's events (no top-level campaignId).
  await test("16 the release event never reaches the tenant: admin class, no account, absent from the tenant's events and from the campaign console query", async () => {
    const { eventClass } = await import("../../lib/event-classes");
    const { eventsForViewer, isAdminOnlyEvent } = await import("../../lib/engine-visibility");
    const { campaignEventsWhere } = await import("../../lib/campaigns/live-events");
    const { GET: EVENTS } = await import("../../app/api/dashboard/events/route");
    assert.equal(eventClass("campaign_contact_released"), "admin", "classified admin");
    assert.equal(isAdminOnlyEvent("campaign_contact_released"), true);

    const mine = await campaign(1, "running");
    const stuck = await calling(1, mine, "dialing", 91);
    await contact(2, mine); // the campaign keeps running
    const theirs = await campaign(2, "paused", { userId: OTHER });
    await calling(3, theirs, "dialing", 95, { userId: OTHER });
    // Presence control for both readers: an ordinary tenant event of that campaign.
    await db.execute(sql`INSERT INTO events (level, source, event, message, user_id, metadata) VALUES
      ('info', 'web', 'campaign_dial', 'Mock dial', ${TENANT}, ${JSON.stringify({ campaignId: mine, contactId: stuck, attempt: 1 })}::jsonb)`);
    assert.equal((await runRelease()).summary.released, 2);
    const [ev] = await releasedEvents();
    assert.ok(ev, "the admin event exists");
    assert.equal(ev.userId, null, "no account on the row");

    assert.deepEqual(eventsForViewer([{ event: "campaign_contact_released", level: ev.level, message: ev.message, metadata: ev.metadata }], false), [], "pure: dropped from a tenant's list");
    assert.equal(eventsForViewer([{ event: "campaign_contact_released", level: ev.level, message: ev.message, metadata: ev.metadata }], true).length, 1, "pure: an admin keeps it");

    for (const [who, uid, sees] of [["the first tenant", TENANT, ["campaign_dial"]], ["the second tenant", OTHER, []]] as const) {
      g.__campgateSession = { user: { id: uid } };
      const res = await EVENTS(new NextRequest("http://localhost/api/dashboard/events?limit=500"));
      assert.equal(res.status, 200, `${who}: the events route answers`);
      const body = (await res.json()) as { events: Array<{ event: string }> };
      assert.deepEqual(body.events.map((e) => e.event), sees, `${who}: no release event (presence: its own campaign_dial is there)`);
      assert.ok(!JSON.stringify(body).includes("campaign_contact_released"), `${who}: the name is nowhere in the response`);
    }
    g.__campgateSession = null;

    const consoleRows = await rows(sql`SELECT event FROM events WHERE ${campaignEventsWhere(mine)}`);
    assert.deepEqual(consoleRows.map((e) => String(e.event)), ["campaign_dial"], "the campaign console's query returns the campaign's own events only");
    const [byUser] = await rows(sql`SELECT count(*)::int AS n FROM events WHERE event = 'campaign_contact_released' AND user_id IS NOT NULL`);
    assert.equal(Number(byUser.n), 0, "no release event carries an account");
  });

  // A test call's contact (the test-call route writes vars {"__test":"true"})
  // is not a contact the campaign has to finish: alone, it must never complete
  // the campaign (leads imported a minute later would sit queued in a
  // completed campaign). While it is in a call it still keeps the campaign open.
  const TEST_CALL = { vars: { __test: "true" } };
  await test("17a completion ignores test calls: a running campaign with only a failed test contact stays running", async () => {
    const c = await campaign(1, "running");
    await contact(1, c, { status: "failed", attempts: 1, createdAgoMin: 30, ...TEST_CALL });
    await contact(2, c, { status: "completed", attempts: 1, callState: "ended", stateAgoMin: 20, createdAgoMin: 30, ...TEST_CALL });
    assert.deepEqual((await runRelease()).summary, { released: 0, completed: 0, limitReached: false });
    assert.deepEqual(await campaignRow(c), { status: "running", completedAt: null });
    assert.deepEqual(await release().completeFinishedCampaigns(db as never, { campaignId: c }), [], "scoped sweep: not completed either");
  });

  await test("17b completion ignores test calls: a failed test contact plus final real contacts completes", async () => {
    const c = await campaign(1, "running");
    await contact(1, c, { status: "failed", attempts: 1, createdAgoMin: 30, ...TEST_CALL });
    await contact(2, c, { status: "no_answer", attempts: 1, createdAgoMin: 300 });
    await contact(3, c, { status: "completed", attempts: 1, createdAgoMin: 300 });
    assert.deepEqual((await runRelease()).summary, { released: 0, completed: 1, limitReached: false });
    const row = await campaignRow(c);
    assert.equal(row.status, "completed");
    assert.notEqual(row.completedAt, null);
  });

  await test("17c a test call still in progress keeps the campaign open: test contact 'calling', real contacts final: stays running", async () => {
    const c = await campaign(1, "running");
    const inTest = await contact(1, c, { status: "calling", attempts: 1, callState: "", stateAgoMin: null, createdAgoMin: 5, ...TEST_CALL });
    await contact(2, c, { status: "failed", attempts: 3, createdAgoMin: 300 });
    assert.deepEqual((await runRelease()).summary, { released: 0, completed: 0, limitReached: false });
    assert.deepEqual(await campaignRow(c), { status: "running", completedAt: null });
    assert.equal((await read(inTest)).status, "calling");
    // Once that test call is over (released here, 91 minutes old) the real contacts decide.
    await db.execute(sql`UPDATE campaign_contacts SET created_at = now() - interval '91 minutes' WHERE id = ${inTest}`);
    assert.deepEqual((await runRelease()).summary, { released: 1, completed: 1, limitReached: false });
    assert.equal((await campaignRow(c)).status, "completed");
  });

  await test("18 an event that cannot be written is reported as such: the release counts stay right, the sweep still runs", async () => {
    const stuckCampaign = await campaign(1, "running");
    const stuck = await calling(1, stuckCampaign, "dialing", 91);
    const lines: string[] = [];
    const errors: unknown[][] = [];
    const summary = await release().runCampaignRelease({
      mode: "on",
      log: (l) => lines.push(l),
      logError: (...a) => errors.push(a),
      writeEvent: async () => {
        throw new TypeError(`mock event failure for ${NUMBER(1)} of Mock Contact 1`);
      },
    });
    assert.deepEqual(summary, { released: 1, completed: 1, limitReached: false }, "released and completed are counted");
    assert.deepEqual(errors, [["[campaign-release] event not written", "TypeError"]], "ONE error line, about the event, error class only");
    assert.deepEqual(lines, ["[campaign-release] released 1, completed 1"], "the counts line is still printed");
    await assertReleased(stuck, "the contact");
    assert.equal((await campaignRow(stuckCampaign)).status, "completed", "the sweep ran after the failed event write");
    assert.deepEqual(await eventNames(), [], "no event row");
  });

  // Two passes at once. The overlap is FORCED, not hoped for: pass A runs
  // inside a transaction that is kept open, so its 200 rows are updated and
  // locked but NOT committed while pass B runs to its end on another
  // connection. PRESENCE CONTROL: during that time a third reader still sees
  // all 300 contacts 'calling' before B, and only B's 100 as 'failed' after B
  // (A's 200 are still invisible): B really ran against A's uncommitted
  // locks. B neither waits (FOR UPDATE SKIP LOCKED) nor takes A's rows.
  await test("19 two passes at the same instant: no contact released twice, one event per pass, disjoint lists, total = the stuck set", async () => {
    const c = await campaign(1, "paused");
    const seed = (n: number) =>
      db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, status, attempts, call_state, call_state_at, created_at)
        SELECT ${c}, ${TENANT}, '+1555010' || (1000 + g)::text, 'Mock Bulk ' || g, 'calling', 1, 'dialing',
          now() - make_interval(mins => 100 + g), now() - interval '9 hours'
        FROM generate_series(1, ${n}::int) AS g`);
    const countStatus = async (status: string) =>
      Number((await rows(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE campaign_id = ${c} AND status = ${status}`))[0].n);
    const allIds = async () => (await rows(sql`SELECT id FROM campaign_contacts WHERE campaign_id = ${c}`)).map((r) => String(r.id)).sort();
    const assertDisjointCover = async (what: string) => {
      const lists = (await releasedEvents()).map((e) => e.metadata.contacts.map((k) => k.contactId));
      const flat = lists.flat();
      assert.equal(new Set(flat).size, flat.length, `${what}: no contact listed twice`);
      assert.deepEqual([...flat].sort(), await allIds(), `${what}: the events list exactly the stuck set`);
      return lists.map((l) => l.length);
    };

    await seed(300);
    const noLog = { mode: "on" as const, log: () => {}, logError: (...a: unknown[]) => assert.fail(`unexpected error line: ${a.map(String).join(" ")}`) };
    let seenBeforeB = -1;
    let failedSeenAfterB = -1;
    let a: ReleaseSummary | null = null;
    let b: ReleaseSummary | null = null;
    await db.transaction(async (tx) => {
      a = (await release().runCampaignRelease({ executor: tx as never, ...noLog })) as ReleaseSummary;
      seenBeforeB = await countStatus("calling"); // another connection: A is not committed
      b = (await within("pass B, against pass A's locks", release().runCampaignRelease(noLog))) as ReleaseSummary;
      failedSeenAfterB = await countStatus("failed");
    });
    assert.deepEqual(a, { released: 200, completed: 0, limitReached: true }, "pass A: the 200 oldest");
    assert.deepEqual(b, { released: 100, completed: 0, limitReached: false }, "pass B: the 100 pass A had not locked");
    assert.equal(seenBeforeB, 300, "presence: before B, A's 200 were updated but not committed (300 still 'calling' from outside)");
    assert.equal(failedSeenAfterB, 100, "presence: B finished while A was still open (only B's 100 visible as 'failed')");
    assert.equal(await countStatus("failed"), 300, "after A commits: every contact released");
    assert.deepEqual(await assertDisjointCover("forced overlap"), [200, 100], "one event per pass");
    assert.deepEqual((await runRelease()).summary, { released: 0, completed: 0, limitReached: false }, "a third pass: nothing left");

    // The same from four connections started together (no forced overlap
    // here: whatever the interleaving, the lists must be disjoint and cover).
    await db.execute(sql`DELETE FROM events`);
    await db.execute(sql`DELETE FROM campaign_contacts WHERE campaign_id = ${c}`);
    await seed(300);
    const together = await within("four passes started together", Promise.all([1, 2, 3, 4].map(async () => (await release().runCampaignRelease(noLog)) as ReleaseSummary)));
    assert.equal(together.reduce((n, r) => n + r.released, 0), 300, "started together: 300 released in all");
    const sizes = await assertDisjointCover("started together");
    assert.equal(sizes.length, together.filter((r) => r.released > 0).length, "one event per pass that released something");
    assert.equal(await countStatus("failed"), 300);
  });

  // A result landing DURING the release, as the result route writes it: its
  // UPDATE holds the contact's row (not committed yet) when the release
  // statement runs. The release skips the locked row instead of waiting, so
  // the result wins. PRESENCE CONTROL: the other stuck contact IS released by
  // that same statement while the result's transaction is still open, and
  // from outside the contact is still 'calling' at that moment.
  await test("20 a result landing during the release wins: the contact ends 'completed', not 'failed', and is not in the event", async () => {
    const c = await campaign(1, "paused");
    const withResult = await calling(1, c, "ended", 100);
    const other = await calling(2, c, "dialing", 95);
    let duringStatus = "";
    let during: ReleaseSummary | null = null;
    await db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE campaign_contacts SET status = 'completed', claimed_at = NULL, call_state = 'ended', call_state_at = now() WHERE id = ${withResult}`);
      during = (await within("the release, against the result's row lock", runRelease())).summary;
      duringStatus = (await read(withResult)).status; // another connection: the result is not committed
    });
    assert.deepEqual(during, { released: 1, completed: 0, limitReached: false }, "presence: the release ran during the result's transaction and took the other contact");
    assert.equal(duringStatus, "calling", "presence: the result was not committed yet when the release returned");
    await assertReleased(other, "the other stuck contact");
    assert.equal((await read(withResult)).status, "completed", "the result wins");
    assert.deepEqual((await releasedEvents()).map((e) => e.metadata.contacts.map((k) => k.contactId)), [[other]], "the contact with a result is not listed");
    assert.deepEqual((await runRelease()).summary, { released: 0, completed: 0, limitReached: false }, "the next pass leaves it alone");
    assert.equal((await read(withResult)).status, "completed");
  });

  // OFF and DRY only COUNT. One fixture with every kind of row; the totals are
  // FULL (233 stuck contacts: more than one batch of 200), and "would complete"
  // counts what "on" ends up completing once the stuck contacts are released.
  //   paused P    : 230 stuck contacts                        → 230 released, never completed (paused)
  //   running R1  : 1 stuck + 1 final                         → 1 released, completed ONLY after that release
  //   running R2  : 2 final                                   → completed now
  //   running R3  : 1 failed test call only                   → never completed (nothing real to finish)
  //   running R4  : 1 'calling' for 89 minutes + 1 final      → not stuck, not completed
  //   running R5  : 1 stuck + 1 queued for later              → 1 released, not completed (one left)
  //   running R6  : 1 stuck test call only                    → 1 released, never completed
  //   running R7  : no contact                                → never completed
  const WOULD_RELEASE = 233;
  const WOULD_COMPLETE = 2;
  const seedCountFixture = async () => {
    const p = await campaign(1, "paused");
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, status, attempts, call_state, call_state_at, created_at)
      SELECT ${p}, ${TENANT}, '+1555010' || (1000 + n)::text, 'Mock Bulk ' || n, 'calling', 1, 'dialing',
        now() - make_interval(mins => 100 + n), now() - interval '9 hours'
      FROM generate_series(1, 230) AS n`);
    const r1 = await campaign(2, "running");
    await calling(21, r1, "dialing", 95);
    await contact(22, r1, { status: "no_answer", attempts: 1, createdAgoMin: 300 });
    const r2 = await campaign(3, "running");
    await contact(31, r2, { status: "failed", attempts: 3, createdAgoMin: 300 });
    await contact(32, r2, { status: "completed", attempts: 1, createdAgoMin: 300 });
    const r3 = await campaign(4, "running");
    await contact(41, r3, { status: "failed", attempts: 1, createdAgoMin: 30, vars: { __test: "true" } });
    const r4 = await campaign(5, "running");
    await calling(51, r4, "in_call", 89);
    await contact(52, r4, { status: "failed", attempts: 3, createdAgoMin: 300 });
    const r5 = await campaign(6, "running", { userId: OTHER });
    await calling(61, r5, "ringing", 120, { userId: OTHER });
    await contact(62, r5, { status: "queued", attempts: 1, createdAgoMin: 300, nextInMin: 600, userId: OTHER });
    const r6 = await campaign(7, "running");
    await contact(71, r6, { status: "calling", attempts: 1, callState: "", stateAgoMin: null, createdAgoMin: 200, vars: { __test: "true" } });
    await campaign(8, "running");
    return { r1, r2 };
  };
  const countPass = async (mode: "off" | "dry") => {
    const lines: string[] = [];
    const errors: unknown[][] = [];
    const result = await release().runCampaignRelease({
      mode,
      log: (l) => lines.push(l),
      logError: (...a) => errors.push(a),
      writeEvent: async () => assert.fail("off / dry must never write an event"),
    });
    assert.deepEqual(errors, [], "the count logged no error");
    return { result, lines };
  };

  for (const mode of ["off", "dry"] as const) {
    await test(`21 ${mode}: counts only: no row of any table changes, no event, the line gives the FULL totals (233 > one batch of 200)`, async () => {
      await seedCountFixture();
      const before = await allTables();
      const { result, lines } = await countPass(mode);
      const after = await allTables();
      assert.deepEqual(changedTables(before, after), [], "every table byte for byte (contacts, campaigns, events and the rest)");
      assert.deepEqual(await eventNames(), [], "no event row");
      assert.deepEqual(result, { mode, wouldRelease: WOULD_RELEASE, wouldComplete: WOULD_COMPLETE }, "totals only, no id");
      // Of the 233, one is a test call (R6); the oldest is stuck for 330 minutes: 0 whole days.
      assert.deepEqual(
        lines,
        [`[campaign-release] ${mode}: would release ${WOULD_RELEASE} (1 test call; newest 0 d, oldest 0 d), would complete ${WOULD_COMPLETE}`],
        "ONE line, counts only",
      );
      // A second count gives the same answer: counting changed nothing.
      assert.deepEqual((await countPass(mode)).result, result);
    });

    await test(`21 ${mode}: nothing to release or complete: the line is still printed, with 0 and 0`, async () => {
      const c = await campaign(1, "running");
      await contact(1, c);
      await calling(2, c, "dialing", 89);
      const { result, lines } = await countPass(mode);
      assert.deepEqual(result, { mode, wouldRelease: 0, wouldComplete: 0 });
      assert.deepEqual(lines, [`[campaign-release] ${mode}: would release 0, would complete 0`], "silence is never read as zero");
      await reset(); // no row at all
      assert.deepEqual((await countPass(mode)).lines, [`[campaign-release] ${mode}: would release 0, would complete 0`], "empty database: 0 and 0");
    });
  }

  await test("21 presence: the same fixture in 'on' DOES change rows, and after enough passes it released and completed exactly what dry counted", async () => {
    const { r1, r2 } = await seedCountFixture();
    const dry = (await countPass("dry")).result as ReleaseCount;
    const before = await allTables();
    let released = 0;
    let completed = 0;
    let passes = 0;
    for (; passes < 10; passes++) {
      const { summary } = await runRelease();
      released += summary.released;
      completed += summary.completed;
      if (summary.released === 0 && summary.completed === 0) break;
    }
    const after = await allTables();
    assert.deepEqual(changedTables(before, after), ["campaign_contacts", "campaigns", "events"], "'on' changes contacts, campaigns and writes its events");
    assert.equal(passes, 2, "two working passes (200, then 33), then an idle one");
    assert.deepEqual([released, completed], [dry.wouldRelease, dry.wouldComplete], "'on' ended with exactly the two numbers dry gave");
    assert.deepEqual([released, completed], [WOULD_RELEASE, WOULD_COMPLETE]);
    assert.deepEqual([(await campaignRow(r1)).status, (await campaignRow(r2)).status], ["completed", "completed"]);
    const running = await rows(sql`SELECT count(*)::int AS n FROM campaigns WHERE status = 'running'`);
    assert.equal(Number(running[0].n), 5, "the five other running campaigns stay running");
    assert.deepEqual((await countPass("dry")).result, { mode: "dry", wouldRelease: 0, wouldComplete: 0 }, "nothing left to count");
  });

  await test("22 a failing count never rejects: one error line with the error class, no totals line (a failure is not a zero)", async () => {
    for (const mode of ["off", "dry"] as const) {
      const errors: unknown[][] = [];
      const lines: string[] = [];
      const result = await release().runCampaignRelease({
        mode,
        executor: {
          execute: async () => {
            throw new RangeError(`mock database down while reading ${NUMBER(1)} of Mock Contact 1`);
          },
        },
        log: (l) => lines.push(l),
        logError: (...a) => errors.push(a),
      });
      assert.deepEqual(result, { mode, wouldRelease: null, wouldComplete: null }, `${mode}: no number invented`);
      assert.deepEqual(errors, [["[campaign-release] count failed", "RangeError"]], `${mode}: one error line, error class only`);
      assert.deepEqual(lines, [], `${mode}: no totals line`);
    }
  });

  // What the releasable contacts ARE, in the off / dry line, as counts only:
  // how many are test calls, and the age in WHOLE days (floor) of the most
  // recent and of the oldest. The age is read on the stuck rule's own clock:
  // the last call state, or the creation when there is none (a test call).
  const DAY = 1440;
  const seedDetailFixture = async () => {
    const p = await campaign(1, "paused");
    // Stuck, not a test call: last call state 3 days 23 hours ago (3 whole
    // days, not 4), created 100 days ago (the creation is NOT its clock).
    await calling(1, p, "dialing", 3 * DAY + 23 * 60, { createdAgoMin: 100 * DAY });
    // Stuck, not a test call: 7 days.
    await calling(2, p, "ended", 7 * DAY + 30, { createdAgoMin: 8 * DAY });
    // Stuck test call WITH a call state: 10 days.
    await calling(3, p, "ringing", 10 * DAY + 5, { createdAgoMin: 11 * DAY, vars: { __test: "true" } });
    // Stuck test call as the test-call route leaves it (no call state):
    // created 41 days 12 hours ago (41 whole days, not 42).
    await contact(4, p, { status: "calling", attempts: 1, callState: "", stateAgoMin: null, createdAgoMin: 41 * DAY + 12 * 60, vars: { __test: "true" } });
    // NOT stuck, so in neither number nor age: a call 89 minutes old, a test
    // call 30 minutes old, a FAILED test call 60 days old, a queued contact
    // 90 days old.
    await calling(5, p, "in_call", 89);
    await contact(6, p, { status: "calling", attempts: 1, callState: "", stateAgoMin: null, createdAgoMin: 30, vars: { __test: "true" } });
    await contact(7, p, { status: "failed", attempts: 1, createdAgoMin: 60 * DAY, vars: { __test: "true" } });
    await contact(8, p, { status: "queued", createdAgoMin: 90 * DAY });
  };

  for (const mode of ["off", "dry"] as const) {
    await test(`23a ${mode}: the line says what the stuck contacts are: test calls, newest and oldest age in whole days; nothing is written`, async () => {
      await seedDetailFixture();
      const before = await allTables();
      const { result, lines } = await countPass(mode);
      const after = await allTables();
      assert.deepEqual(lines, [`[campaign-release] ${mode}: would release 4 (2 test calls; newest 3 d, oldest 41 d), would complete 0`]);
      assert.deepEqual(changedTables(before, after), [], "every table byte for byte");
      assert.deepEqual(await eventNames(), [], "no event row");
      assert.deepEqual(result, { mode, wouldRelease: 4, wouldComplete: 0 }, "the returned totals keep their shape");
      assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}|\+\d{6,}|Mock/i.test(lines[0]!), "no id, no number, no name in the line");
    });
  }

  // 23 hours, not 23 h 59 min: a machine stalled for a minute must not flip the day.
  await test("23b whole days are floored: 23 hours is 0 d, 1 day and 1 minute is 1 d; one test call is singular", async () => {
    const p = await campaign(1, "paused");
    await calling(1, p, "dialing", DAY - 60);
    assert.deepEqual((await countPass("dry")).lines, ["[campaign-release] dry: would release 1 (0 test calls; newest 0 d, oldest 0 d), would complete 0"]);
    await contact(2, p, { status: "calling", attempts: 1, callState: "", stateAgoMin: null, createdAgoMin: DAY + 1, vars: { __test: "true" } });
    assert.deepEqual((await countPass("dry")).lines, ["[campaign-release] dry: would release 2 (1 test call; newest 0 d, oldest 1 d), would complete 0"]);
  });

  await test("23c 'on' is unchanged: the same fixture gives today's line and today's event, with no test-call or age detail", async () => {
    await seedDetailFixture();
    const { summary, lines } = await runRelease();
    assert.deepEqual(summary, { released: 4, completed: 0, limitReached: false });
    assert.deepEqual(lines, ["[campaign-release] released 4, completed 0"], "the 'on' line: counts only, as before");
    const [ev, ...more] = await releasedEvents();
    assert.deepEqual(more, [], "one event");
    assert.deepEqual(Object.keys(ev.metadata).sort(), ["contacts", "limitReached", "released"], "the event's fields are unchanged");
    assert.deepEqual(
      ev.metadata.contacts.map((k) => Object.keys(k).sort()),
      [1, 2, 3, 4].map(() => ["campaignId", "contactId", "lastState", "stuckMinutes"]),
      "each listed contact keeps its four fields",
    );
  });

  assert.deepEqual(network, [], "no network attempt");
  if (failures.length) {
    console.log(`\n${failures.length} CAMPAIGN RELEASE DB CASE(S) FAILED:`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log("ALL CAMPAIGN RELEASE DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
