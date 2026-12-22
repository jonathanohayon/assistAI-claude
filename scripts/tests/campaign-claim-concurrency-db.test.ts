// Dispatchers running at the same instant never put more contacts in flight
// than a campaign's `concurrency`, and never claim together more than ONE
// tick's `limit`: the REAL claimCampaignJobs (lib/campaigns/claim.ts) called
// from separate connections against a THROWAWAY Postgres. Nothing is dialled
// (the dispatcher and the dialer are never imported), and the network is
// blocked.
//
// What the claim does: it counts each campaign's free lines (concurrency minus
// the contacts already 'claimed' or 'calling') on its own statement's snapshot.
// Two dispatchers whose statements overlap both count the SAME free lines.
// When they also rank the same contacts, the row locks save the day (the
// second one finds them locked or already claimed). They do NOT when the two
// rank different contacts: the queued set changed between the two snapshots
// (a backoff that ended, a requeue, an import), or the contacts share one
// created_at (a bulk import is one INSERT) and the two plans order them
// differently. Each then fills every free line with its own contacts.
//
// A "slow" dispatcher is a cron-style claim (no campaignId). A filler campaign
// makes its ranking step slow (thousands of queued contacts, each one counting
// thousands of in-flight contacts) and is never claimable (no free line).
//
// CONCURRENCY rounds (campaign TARGET, concurrency N):
//   N "early" contacts (older, in backoff: not due) and N "fresh" ones (due).
//   1. the slow cron claim starts: on its snapshot only the fresh ones are due
//      and N lines are free;
//   2. once it is seen running, the early contacts' backoff ends (committed);
//   3. a campaign-start claim (scoped to TARGET, limit N, as the status route
//      does) runs while the slow one is still ranking.
//   Unprotected: the start claims the N early contacts (N free lines on ITS
//   snapshot), the cron then claims the N fresh ones (N free lines on ITS
//   older snapshot): 2N in flight for a concurrency of N.
//
// LIMIT rounds (campaign WIDE, concurrency far above everything queued):
//   two cron-style claims with the same limit L overlap. Unprotected: the
//   first takes the L oldest contacts, the second skips them and takes the L
//   next: 2L contacts claimed at the same instant, twice one tick's limit.
//
// PRESENCE CONTROL: a green run only counts if the overlap really happened.
// A round is "overlapped" when (1) the slow statement was seen active in
// pg_stat_activity (from another connection) before the second claim was
// called, (2) the slow statement ended measurably AFTER the second claim was
// called (so the second claim's first statement ran while the first one was
// in progress, on another connection: the first one's connection was busy),
// and, in a concurrency round, (3) the slow claim returned exactly the fresh
// contacts (its snapshot predates the end of the early contacts' backoff) and
// (4) it was still seen active after the start claim had returned. Fewer
// overlapped rounds than required fails the test: it would prove nothing.
//
// SEQUENTIAL CONTROL, every round: after both claims settled, a lone claim
// returns exactly what the rule allows (nothing while the lines are full; the
// contacts left once they are freed). It shows the over-claim is a concurrency
// defect only, and that a dispatcher that yielded its turn loses nothing: the
// contacts are claimed on the next turn.
//
// Run with:  bash scripts/campaign-claim-concurrency-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CLAIM_CONCURRENCY_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-claim-concurrency-db (run bash scripts/campaign-claim-concurrency-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
process.env.DATABASE_URL = url;

// Network blocked before any app module is imported (the Postgres driver uses
// a TCP socket, not fetch). Any attempt is counted and fails the test.
let networkAttempts = 0;
globalThis.fetch = (() => {
  networkAttempts++;
  throw new Error("network blocked in tests");
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT = id(0xb1);
const TARGET = id(0xc1); // running, 24/7 UTC, concurrency N
const FILLER = id(0xc2); // running, 24/7 UTC, never a free line: only slows the ranking
const WIDE = id(0xc3); // running, 24/7 UTC, concurrency far above its contacts

const N = 3; // TARGET's concurrency
const L = 4; // one cron tick's limit in the limit rounds
const WIDE_QUEUED = 2 * L + 2; // enough for two full ticks and a rest
const CONCURRENCY_ROUNDS = 3;
const MIN_OVERLAPPED_CONCURRENCY_ROUNDS = 2;
const LIMIT_ROUNDS = 2;
const MIN_OVERLAPPED_LIMIT_ROUNDS = 1;
const FILLER_QUEUED = 3000;
const MIN_SLOW_MS = 800; // a lone cron-style claim must take at least this long
const HEAD_START_MS = 150; // slow statement seen active → wait (its snapshot is taken) → second claim
const MIN_OVERLAP_MS = 100; // the slow claim must end at least this long after the second one was called
const MIN_TAIL_MS = 20; // concurrency rounds: and at least this long after the start claim returned

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const claimModule = await import("../../lib/campaigns/claim");
  const { claimCampaignJobs } = claimModule;
  type Job = Awaited<ReturnType<typeof claimCampaignJobs>>[number];
  // Informational only: when the claim module can tell "I yielded my turn"
  // from "nothing was due", the rounds print it. No verdict depends on it.
  const yielded = (claimModule as unknown as { claimSkipped?: (jobs: Job[]) => boolean }).claimSkipped;
  const turn = (jobs: Job[]) => (typeof yielded === "function" ? (yielded(jobs) ? " (turn yielded)" : " (turn taken)") : "");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };

  // ── Seed ────────────────────────────────────────────────────────────────
  await db.execute(sql`DELETE FROM users`); // cascades to campaigns and contacts
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
    (${TENANT}, 'tenant@example.test', 'x', 'user', 'global', true)`);
  const open = JSON.stringify({ timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24 });
  await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window) VALUES
    (${TARGET}, ${TENANT}, 'Mock Target Campaign', 'running', '+15550100001', ${N}, ${open}::jsonb),
    (${FILLER}, ${TENANT}, 'Mock Filler Campaign', 'running', '+15550100001', 1, ${open}::jsonb),
    (${WIDE}, ${TENANT}, 'Mock Wide Campaign', 'running', '+15550100001', 50, ${open}::jsonb)`);
  await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name)
    SELECT ${FILLER}::uuid, ${TENANT}::uuid, '+1555010' || lpad((g % 8000)::text, 4, '0'), 'Mock Filler ' || g
    FROM generate_series(1, ${FILLER_QUEUED}::int) g`);
  let fillerInFlight = 0;
  const addInFlight = async (n: number) => {
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, status, attempts)
      SELECT ${FILLER}::uuid, ${TENANT}::uuid, '+1555010' || lpad((g % 8000)::text, 4, '0'), 'Mock In Flight ' || g, 'calling', 1
      FROM generate_series(1, ${n}::int) g`);
    fillerInFlight += n;
    await db.execute(sql`ANALYZE campaign_contacts`);
  };

  // ── Calibration: make a lone cron-style claim slow enough ───────────────
  // Its cost is (queued fillers) × (in-flight fillers): grow the second
  // factor until one claim takes MIN_SLOW_MS. Nothing is claimable yet (the
  // TARGET and WIDE campaigns have no contact, the filler has no free line).
  // Each step keeps the FASTER of two claims, as in campaign-claim-race-db:
  // the very first one also pays for a cold read of Postgres' timezone files.
  let soloMs = 0;
  for (let step = 0; step < 10; step++) {
    if (step === 0) await addInFlight(300);
    soloMs = Infinity;
    for (let i = 0; i < 2; i++) {
      const t0 = performance.now();
      const got = await claimCampaignJobs(50);
      soloMs = Math.min(soloMs, performance.now() - t0);
      assert.equal(got.length, 0, "calibration: nothing is claimable (the filler campaign has no free line)");
    }
    if (soloMs >= MIN_SLOW_MS) break;
    if (fillerInFlight >= 400_000) break;
    const factor = Math.min(8, Math.max(1.5, (MIN_SLOW_MS * 1.3) / Math.max(soloMs, 1)));
    await addInFlight(Math.ceil(fillerInFlight * (factor - 1)));
  }
  assert.ok(
    soloMs >= MIN_SLOW_MS,
    `calibration: a lone cron-style claim takes ${soloMs.toFixed(0)} ms with ${FILLER_QUEUED} queued × ${fillerInFlight} in-flight fillers; ` +
      `it must take ≥ ${MIN_SLOW_MS} ms for the overlap to be forced`,
  );
  const fillerState = async () =>
    String(
      (await rows(sql`SELECT md5(string_agg(id::text || status || attempts::text || coalesce(claimed_at::text, ''), '|' ORDER BY id)) AS h
        FROM campaign_contacts WHERE campaign_id = ${FILLER}`))[0].h,
    );
  const fillerBefore = await fillerState();
  console.log(`  ok calibration: a lone cron-style claim takes ${soloMs.toFixed(0)} ms (${FILLER_QUEUED} queued × ${fillerInFlight} in-flight fillers), claims nothing`);

  // ── Helpers for the rounds ──────────────────────────────────────────────
  /** Backends (other than this query's own) running the claim statement right now. */
  const activeClaimPids = async () =>
    (
      await rows(sql`SELECT pid FROM pg_stat_activity
        WHERE state = 'active' AND pid <> pg_backend_pid()
          AND query LIKE '%ranked AS (%' AND query NOT LIKE '%pg_stat_activity%'`)
    ).map((r) => Number(r.pid));
  const waitForActiveClaims = async (n: number, timeoutMs: number) => {
    const until = performance.now() + timeoutMs;
    let pids: number[] = [];
    while (performance.now() < until) {
      pids = await activeClaimPids();
      if (new Set(pids).size >= n) break;
      await sleep(5);
    }
    return [...new Set(pids)];
  };
  /** A claim in flight: its result, and when it settled. */
  const track = (p: Promise<Job[]>) => {
    const t: { endedAt: number; jobs: Promise<Job[]> } = {
      endedAt: 0,
      jobs: p.then((jobs) => {
        t.endedAt = performance.now();
        return jobs;
      }),
    };
    t.jobs.catch(() => {}); // awaited later; never an unhandled rejection meanwhile
    return t;
  };
  const clearContacts = async () => {
    await db.execute(sql`DELETE FROM campaign_contacts WHERE campaign_id IN (${TARGET}, ${WIDE})`);
  };
  const contactsOf = async (campaign: string) =>
    (await rows(sql`SELECT id, contact_name, status, attempts FROM campaign_contacts WHERE campaign_id = ${campaign}`)).map((r) => ({
      id: String(r.id),
      name: String(r.contact_name),
      status: String(r.status),
      attempts: Number(r.attempts),
    }));
  const inFlight = (table: Array<{ status: string }>) => table.filter((r) => r.status === "claimed" || r.status === "calling").length;
  /** Checks shared by both kinds of round: every job is a contact of `campaign`, claimed once. */
  const commonViolations = (label: string, campaign: string, all: Job[], table: Array<{ id: string; status: string; attempts: number }>) => {
    const out: string[] = [];
    const known = new Set(table.map((r) => r.id));
    const perContact = new Map<string, number>();
    for (const j of all) perContact.set(j.contactId, (perContact.get(j.contactId) ?? 0) + 1);
    for (const j of all) {
      if (!known.has(j.contactId) || j.campaignId !== campaign) out.push(`${label}: a claim returned a contact outside the round's campaign (${j.contactId})`);
    }
    const twice = [...perContact.entries()].filter(([, n]) => n > 1);
    if (twice.length > 0) out.push(`${label}: ${twice.length} contact(s) returned by more than one claim`);
    const over = table.filter((r) => r.attempts > 1);
    if (over.length > 0) out.push(`${label}: ${over.length} contact(s) with attempts > 1`);
    if (inFlight(table) !== perContact.size) out.push(`${label}: ${inFlight(table)} contact(s) claimed in the table, ${perContact.size} distinct contact(s) returned`);
    if (all.length === 0) out.push(`${label}: no claim returned any contact`);
    return out;
  };

  const violations: string[] = [];

  // ── Concurrency rounds: a cron tick and a campaign start ────────────────
  let overlappedConcurrency = 0;
  for (let round = 1; round <= CONCURRENCY_ROUNDS; round++) {
    const label = `concurrency round ${round}`;
    await clearContacts();
    // Distinct created_at on purpose: the order never depends on a tie.
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, created_at, next_attempt_at)
      SELECT ${TARGET}::uuid, ${TENANT}::uuid, '+1555010' || lpad((8000 + g)::text, 4, '0'), 'Mock Early ' || g,
        now() - interval '2 hours' + g * interval '1 second', now() + interval '1 hour'
      FROM generate_series(1, ${N}::int) g`);
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, created_at)
      SELECT ${TARGET}::uuid, ${TENANT}::uuid, '+1555010' || lpad((9000 + g)::text, 4, '0'), 'Mock Fresh ' || g,
        now() - interval '1 hour' + g * interval '1 second'
      FROM generate_series(1, ${N}::int) g`);
    const seeded = await contactsOf(TARGET);
    const freshIds = new Set(seeded.filter((r) => r.name.startsWith("Mock Fresh")).map((r) => r.id));
    assert.equal(seeded.length, 2 * N);
    assert.equal(freshIds.size, N);

    // 1. the slow cron tick; 2. the early contacts' backoff ends; 3. the start.
    const cron = track(claimCampaignJobs(50));
    const pidsBefore = await waitForActiveClaims(1, 5000);
    await sleep(HEAD_START_MS);
    await db.execute(sql`UPDATE campaign_contacts SET next_attempt_at = now() - interval '1 minute'
      WHERE campaign_id = ${TARGET} AND contact_name LIKE 'Mock Early %'`);
    const startCalledAt = performance.now();
    const startJobs = await claimCampaignJobs(N, { campaignId: TARGET });
    const startReturnedAt = performance.now();
    const pidsAfter = await activeClaimPids();
    const cronJobs = await cron.jobs;

    const cronTookFresh = cronJobs.length === N && cronJobs.every((j) => freshIds.has(j.contactId));
    const overlapped =
      pidsBefore.length >= 1 &&
      cron.endedAt - startCalledAt >= MIN_OVERLAP_MS &&
      cron.endedAt - startReturnedAt >= MIN_TAIL_MS &&
      pidsAfter.some((p) => pidsBefore.includes(p)) &&
      cronTookFresh;
    if (overlapped) overlappedConcurrency++;

    const all = [...startJobs, ...cronJobs];
    const table = await contactsOf(TARGET);
    violations.push(...commonViolations(label, TARGET, all, table));
    if (inFlight(table) > N) {
      violations.push(`${label}: ${inFlight(table)} contacts claimed at the same time in a campaign whose concurrency is ${N} (start claimed ${startJobs.length}, cron claimed ${cronJobs.length})`);
    }
    console.log(
      `  ${label}: start claimed ${startJobs.length}${turn(startJobs)}, cron claimed ${cronJobs.length}${turn(cronJobs)}; in flight ${inFlight(table)} for a concurrency of ${N}; ` +
        `cron seen running before the start: ${pidsBefore.length >= 1 ? "yes" : "no"}, still running after it returned: ${pidsAfter.some((p) => pidsBefore.includes(p)) ? "yes" : "no"}; ` +
        `cron ended ${(cron.endedAt - startCalledAt).toFixed(0)} ms after the start was called, ${(cron.endedAt - startReturnedAt).toFixed(0)} ms after it returned; ` +
        `cron took the fresh contacts: ${cronTookFresh ? "yes" : "no"}; overlapped: ${overlapped ? "yes" : "no"}`,
    );

    // Sequential control. Lines full → a lone start claims nothing…
    const full = await claimCampaignJobs(N, { campaignId: TARGET });
    if (inFlight(table) >= N && full.length !== 0) violations.push(`${label}: a lone claim took ${full.length} contact(s) while every line was in use`);
    // …and once the calls are over, the next turn claims what was left (≤ N).
    await db.execute(sql`UPDATE campaign_contacts SET status = 'completed', claimed_at = NULL
      WHERE campaign_id = ${TARGET} AND status IN ('claimed', 'calling')`);
    const left = (await contactsOf(TARGET)).filter((r) => r.status === "queued").length;
    const next = await claimCampaignJobs(N, { campaignId: TARGET });
    if (next.length !== Math.min(N, left)) {
      violations.push(`${label}: with every line free and ${left} contact(s) left, the next lone claim took ${next.length} (expected ${Math.min(N, left)})`);
    }
  }

  // ── Limit rounds: two cron ticks ────────────────────────────────────────
  let overlappedLimit = 0;
  let maxSimultaneousBackends = 0;
  for (let round = 1; round <= LIMIT_ROUNDS; round++) {
    const label = `limit round ${round}`;
    await clearContacts();
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, created_at)
      SELECT ${WIDE}::uuid, ${TENANT}::uuid, '+1555010' || lpad((9500 + g)::text, 4, '0'), 'Mock Wide ' || g,
        now() - interval '1 hour' + g * interval '1 second'
      FROM generate_series(1, ${WIDE_QUEUED}::int) g`);

    const first = track(claimCampaignJobs(L));
    const pidsBefore = await waitForActiveClaims(1, 5000);
    await sleep(HEAD_START_MS);
    const secondCalledAt = performance.now();
    const second = track(claimCampaignJobs(L));
    // Informational: two backends in the claim statement at the same instant
    // (only an unprotected claim shows two; a yielded turn never gets there).
    const pidsBoth = await waitForActiveClaims(2, 150);
    maxSimultaneousBackends = Math.max(maxSimultaneousBackends, pidsBoth.length);
    const [firstJobs, secondJobs] = [await first.jobs, await second.jobs];

    const overlapped = pidsBefore.length >= 1 && first.endedAt - secondCalledAt >= MIN_OVERLAP_MS;
    if (overlapped) overlappedLimit++;

    const all = [...firstJobs, ...secondJobs];
    const table = await contactsOf(WIDE);
    violations.push(...commonViolations(label, WIDE, all, table));
    // Only an overlapped pair is judged: two ticks one AFTER the other may
    // each claim their own limit, that is the rule.
    if (overlapped && inFlight(table) > L) {
      violations.push(`${label}: two cron ticks with limit ${L} running at the same instant claimed ${inFlight(table)} contacts together (${firstJobs.length} + ${secondJobs.length})`);
    }
    console.log(
      `  ${label}: first tick claimed ${firstJobs.length}${turn(firstJobs)}, second tick claimed ${secondJobs.length}${turn(secondJobs)}; ${inFlight(table)} claimed for a limit of ${L}; ` +
        `first seen running before the second: ${pidsBefore.length >= 1 ? "yes" : "no"}; first ended ${(first.endedAt - secondCalledAt).toFixed(0)} ms after the second was called; ` +
        `${pidsBoth.length} backend(s) in the claim statement at once; overlapped: ${overlapped ? "yes" : "no"}`,
    );

    // Sequential control: the next lone claim takes its own limit of what is
    // left (scoped to the campaign only to keep the suite fast).
    const left = table.filter((r) => r.status === "queued").length;
    const next = await claimCampaignJobs(L, { campaignId: WIDE });
    if (next.length !== Math.min(L, left)) {
      violations.push(`${label}: with ${left} contact(s) left, the next lone claim took ${next.length} (expected ${Math.min(L, left)})`);
    }
  }

  // ── Verdict ─────────────────────────────────────────────────────────────
  assert.deepEqual(violations, [], `concurrent dispatchers claimed more than the rule allows:\n  ${violations.join("\n  ")}`);
  assert.ok(
    overlappedConcurrency >= MIN_OVERLAPPED_CONCURRENCY_ROUNDS && overlappedLimit >= MIN_OVERLAPPED_LIMIT_ROUNDS,
    `no overlap observed: the test proves nothing (concurrency rounds overlapped ${overlappedConcurrency}/${CONCURRENCY_ROUNDS}, need ${MIN_OVERLAPPED_CONCURRENCY_ROUNDS}; ` +
      `limit rounds overlapped ${overlappedLimit}/${LIMIT_ROUNDS}, need ${MIN_OVERLAPPED_LIMIT_ROUNDS})`,
  );
  assert.equal(await fillerState(), fillerBefore, "the filler campaign's contacts were never claimed or changed");
  assert.equal(networkAttempts, 0, "no network attempt");
  console.log(
    `  ok ${CONCURRENCY_ROUNDS} concurrency rounds (cron + start, concurrency ${N}) and ${LIMIT_ROUNDS} limit rounds (two crons, limit ${L}): ` +
      `never more than ${N} in flight, never more than ${L} per instant; ` +
      `presence control: ${overlappedConcurrency}/${CONCURRENCY_ROUNDS} and ${overlappedLimit}/${LIMIT_ROUNDS} rounds overlapped`,
  );
  console.log("ALL CAMPAIGN CLAIM CONCURRENCY DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
