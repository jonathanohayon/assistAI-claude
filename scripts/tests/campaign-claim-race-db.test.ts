// Two dispatchers never claim the same campaign contact: the REAL
// claimCampaignJobs (lib/campaigns/claim.ts) called from several connections
// at once against a THROWAWAY Postgres. Nothing is dialled (the dispatcher and
// the dialer are never imported), and the network is blocked.
// TARGET since the one-dispatcher lock: the concurrent claims call the claim STATEMENT without it (claimStatementUnlocked);
// through claimCampaignJobs they can no longer overlap, and this suite proves the statement's own status re-checks.
//
// The race this test forces (READ COMMITTED):
//   - "slow" dispatchers: cron-style claims (no campaignId). A filler campaign
//     makes their ranking step slow (thousands of queued contacts, each one
//     counting thousands of in-flight contacts), and is never claimable (no
//     free slot), so the only contacts they can claim are the TARGET ones;
//   - a "fast" dispatcher: a campaign-start claim scoped to the TARGET
//     campaign. It is started once the slow statements are seen running, and
//     it commits while they are still ranking.
//   The slow statements took their snapshot before that commit: they still see
//   the TARGET contacts as queued. When they reach the row lock, the rows are
//   not locked any more (so SKIP LOCKED skips nothing): Postgres locks the
//   rows' LATEST version and re-evaluates the locking query's own conditions
//   on it. A claim that does not re-check `status = 'queued'` there claims the
//   contact a second time (attempts 2, a second call to the same person).
//
// PRESENCE CONTROL: a green run only counts if the overlap really happened.
// A round is "overlapped" when (1) every slow statement was seen active in
// pg_stat_activity before the fast claim started, (2) the fast claim returned
// every TARGET contact (the slow ones had not locked them yet) and (3) every
// slow statement finished measurably after the fast claim returned. Fewer
// overlapped rounds than required fails the test: it would prove nothing.
//
// Two connections, how we know: lib/db uses one pool (max 5) and each
// db.execute is one statement on one pooled connection; the test also reads
// pg_stat_activity and requires two distinct backend pids running the claim
// statement at the same instant.
//
// Run with:  bash scripts/campaign-claim-race-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";

const url = process.env.CLAIM_RACE_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-claim-race-db (run bash scripts/campaign-claim-race-db.sh)");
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
const TARGET = id(0xc1); // running, 24/7 UTC, room for every target contact
const FILLER = id(0xc2); // running, 24/7 UTC, never a free slot: only slows the ranking

const SLOW_DISPATCHERS = 2; // cron-style claims per round
const ROUNDS = 5;
const MIN_OVERLAPPED_ROUNDS = 3;
const TARGETS = 5; // fresh queued contacts per round
const FILLER_QUEUED = 3000;
const MIN_SLOW_MS = 800; // a lone cron-style claim must take at least this long
const HEAD_START_MS = 150; // slow statements seen active → wait → fast claim
const MIN_TAIL_MS = 20; // a slow claim must end at least this long after the fast one

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { claimCampaignJobs, claimStatementUnlocked } = await import("../../lib/campaigns/claim");
  type Job = Awaited<ReturnType<typeof claimCampaignJobs>>[number];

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
    (${TARGET}, ${TENANT}, 'Mock Target Campaign', 'running', '+15550100001', 50, ${open}::jsonb),
    (${FILLER}, ${TENANT}, 'Mock Filler Campaign', 'running', '+15550100001', 1, ${open}::jsonb)`);
  await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name)
    SELECT ${FILLER}::uuid, ${TENANT}::uuid, '+1555010' || lpad((g % 10000)::text, 4, '0'), 'Mock Filler ' || g
    FROM generate_series(1, ${FILLER_QUEUED}::int) g`);
  let fillerInFlight = 0;
  const addInFlight = async (n: number) => {
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name, status, attempts)
      SELECT ${FILLER}::uuid, ${TENANT}::uuid, '+1555010' || lpad((g % 10000)::text, 4, '0'), 'Mock In Flight ' || g, 'calling', 1
      FROM generate_series(1, ${n}::int) g`);
    fillerInFlight += n;
    await db.execute(sql`ANALYZE campaign_contacts`);
  };

  // ── Calibration: make a lone cron-style claim slow enough ───────────────
  // Its cost is (queued fillers) × (in-flight fillers): grow the second
  // factor until one claim takes MIN_SLOW_MS. Nothing is claimable yet (the
  // TARGET campaign has no contact, the filler has no free slot).
  // Each step keeps the FASTER of two claims: the very first one also pays for
  // a cold read of Postgres' timezone files (about 1 s on a CI runner), which
  // the rounds do not pay. Taken alone it ended the calibration at once, with
  // claims far too fast to overlap.
  let soloMs = 0;
  for (let step = 0; step < 10; step++) {
    if (step === 0) await addInFlight(300);
    soloMs = Infinity;
    for (let i = 0; i < 2; i++) {
      const t0 = performance.now();
      const got = await claimCampaignJobs(50);
      soloMs = Math.min(soloMs, performance.now() - t0);
      assert.equal(got.length, 0, "calibration: nothing is claimable (the filler campaign has no free slot)");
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

  // ── Rounds ──────────────────────────────────────────────────────────────
  const violations: string[] = [];
  let overlappedRounds = 0;
  let maxSimultaneousBackends = 0;
  for (let round = 1; round <= ROUNDS; round++) {
    await db.execute(sql`DELETE FROM campaign_contacts WHERE campaign_id = ${TARGET}`);
    await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name)
      SELECT ${TARGET}::uuid, ${TENANT}::uuid, '+1555010' || lpad((9000 + g)::text, 4, '0'), 'Mock Target ' || g
      FROM generate_series(1, ${TARGETS}::int) g`);
    const targetIds = new Set((await rows(sql`SELECT id FROM campaign_contacts WHERE campaign_id = ${TARGET}`)).map((r) => String(r.id)));
    assert.equal(targetIds.size, TARGETS);

    // Slow dispatchers first; the fast one once they are seen running.
    const slow = Array.from({ length: SLOW_DISPATCHERS }, () => track(claimStatementUnlocked(db, 50)));
    const pids = await waitForActiveClaims(SLOW_DISPATCHERS, 5000);
    maxSimultaneousBackends = Math.max(maxSimultaneousBackends, pids.length);
    await sleep(HEAD_START_MS);
    const fastJobs = await claimStatementUnlocked(db, 50, { campaignId: TARGET });
    const fastEndedAt = performance.now(); // the fast claim is committed (one autocommit statement)
    const slowJobs = await Promise.all(slow.map((s) => s.jobs));
    const tails = slow.map((s) => s.endedAt - fastEndedAt);

    const overlapped = pids.length >= SLOW_DISPATCHERS && fastJobs.length === TARGETS && tails.every((ms) => ms >= MIN_TAIL_MS);
    if (overlapped) overlappedRounds++;

    // Every contact is claimed at most once: by the returned jobs, and in the table.
    const all = [...fastJobs, ...slowJobs.flat()];
    const perContact = new Map<string, number>();
    for (const j of all) perContact.set(j.contactId, (perContact.get(j.contactId) ?? 0) + 1);
    for (const j of all) {
      if (!targetIds.has(j.contactId) || j.campaignId !== TARGET) violations.push(`round ${round}: a claim returned a contact outside the target campaign (${j.contactId})`);
    }
    const twice = [...perContact.entries()].filter(([, n]) => n > 1);
    if (twice.length > 0) violations.push(`round ${round}: ${twice.length} contact(s) returned by more than one claim (${twice.map(([c, n]) => `${c} ×${n}`).join(", ")})`);
    if (all.length > TARGETS) violations.push(`round ${round}: ${all.length} jobs claimed for ${TARGETS} contacts`);
    const table = await rows(sql`SELECT id, status, attempts FROM campaign_contacts WHERE campaign_id = ${TARGET}`);
    const over = table.filter((r) => Number(r.attempts) > 1);
    if (over.length > 0) violations.push(`round ${round}: ${over.length} contact(s) with attempts > 1 (${over.map((r) => `${String(r.id)} attempts ${String(r.attempts)}`).join(", ")})`);
    const claimedInTable = table.filter((r) => r.status === "claimed").length;
    if (claimedInTable !== perContact.size) violations.push(`round ${round}: ${claimedInTable} contact(s) claimed in the table, ${perContact.size} distinct contact(s) returned`);
    if (all.length === 0) violations.push(`round ${round}: no claim returned any contact`);

    console.log(
      `  round ${round}: fast claimed ${fastJobs.length}, slow claimed ${slowJobs.map((j) => j.length).join(" + ")}; ` +
        `${pids.length} backend(s) seen running the claim before the fast one; slow ended ${tails.map((ms) => `${ms.toFixed(0)} ms`).join(", ")} after it; ` +
        `overlapped: ${overlapped ? "yes" : "no"}; max attempts ${Math.max(...table.map((r) => Number(r.attempts)))}`,
    );
  }

  // ── Verdict ─────────────────────────────────────────────────────────────
  assert.deepEqual(violations, [], `a contact was claimed more than once:\n  ${violations.join("\n  ")}`);
  assert.ok(
    overlappedRounds >= MIN_OVERLAPPED_ROUNDS && maxSimultaneousBackends >= 2,
    `no overlap observed: the test proves nothing (overlapped rounds ${overlappedRounds}/${ROUNDS}, need ${MIN_OVERLAPPED_ROUNDS}; ` +
      `${maxSimultaneousBackends} backend(s) seen running the claim at the same instant, need 2)`,
  );
  assert.equal(await fillerState(), fillerBefore, "the filler campaign's contacts were never claimed or changed");
  assert.equal(networkAttempts, 0, "no network attempt");
  console.log(
    `  ok ${ROUNDS} rounds × (${SLOW_DISPATCHERS} slow + 1 fast) claims over ${TARGETS} fresh contacts: every contact claimed at most once, attempts ≤ 1; ` +
      `presence control: ${overlappedRounds}/${ROUNDS} rounds overlapped, ${maxSimultaneousBackends} backends at the same instant`,
  );
  console.log("ALL CAMPAIGN CLAIM RACE DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
