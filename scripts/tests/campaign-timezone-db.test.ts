// A campaign's call-window timezone that Postgres does not recognise must
// never stop the claim of the OTHER campaigns: through the REAL claim
// (lib/campaigns/claim.ts, claimCampaignJobs) against a THROWAWAY Postgres.
//   - a running campaign with an unusable timezone beside a healthy running
//     one: the healthy one's contacts are claimed, the bad one's are not, and
//     the claim does not throw (cron claim, and a claim scoped to a campaign);
//   - presence control: the bad campaign's contacts are claimed once its
//     timezone is corrected;
//   - a healthy campaign outside its call hours is still not claimed;
//   - recognised zones keep their meaning: the hours are read in the
//     campaign's zone, names in any letter case and abbreviations included.
//   - the dry run (dispatchDueJobs in "dry") has the same protection.
// Only the claim and the dry run run: nothing is dialled; every fetch and DNS lookup
// is refused. Every case runs even after a failure, so one run shows them all.
// Run with:  bash scripts/campaign-timezone-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555010 numbers).

import assert from "node:assert/strict";
import dns from "node:dns";

const url = process.env.CAMPAIGN_TIMEZONE_DB_URL;
if (!url) {
  console.log("SKIPPED campaign-timezone-db (run bash scripts/campaign-timezone-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
process.env.DATABASE_URL = url;

// Nothing leaves the process. Every fetch and every DNS lookup is recorded
// and refused.
const network = { fetch: [] as string[], dns: [] as string[] };
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  network.fetch.push(u);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
(dns.promises as { lookup: unknown }).lookup = async (hostname: string) => {
  network.dns.push(hostname);
  throw new Error("test: no DNS");
};

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const TENANT_A = id(0xa1);
const TENANT_B = id(0xb1); // another account: the bad campaign is not the healthy one's
const GOOD = id(0xc1); // tenant A: running, 24/7 UTC, 2 contacts due
const CLOSED = id(0xc2); // tenant A: running, call hours 0–0 UTC, 1 contact due
const BAD = id(0xc3); // tenant B: running, 24/7, the timezone under test, 2 contacts due

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const win = (timezone: unknown, startHour = 0, endHour = 24) => ({ timezone, days: ALL_DAYS, startHour, endHour });
const withoutTimezone = { days: ALL_DAYS, startHour: 0, endHour: 24 };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { claimCampaignJobs } = await import("../../lib/campaigns/claim");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };

  let phoneSeq = 0;
  const phone = () => `+1555010${String(++phoneSeq).padStart(4, "0")}`;

  async function reset() {
    await db.execute(sql`DELETE FROM users`); // cascades to campaigns and contacts
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${TENANT_A}, 'tenant-a@example.test', 'x', 'user', 'global', true),
      (${TENANT_B}, 'tenant-b@example.test', 'x', 'user', 'global', true)`);
    phoneSeq = 0;
  }
  async function campaign(
    campaignId: string,
    userId: string,
    window: Record<string, unknown>,
    opts: { status?: string; contacts?: number; concurrency?: number } = {},
  ) {
    const contacts = opts.contacts ?? 2;
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, from_number, concurrency, call_window) VALUES
      (${campaignId}, ${userId}, ${`Mock Campaign ${campaignId.slice(-2)}`}, ${opts.status ?? "running"}, '+15550100001',
       ${opts.concurrency ?? contacts}, ${JSON.stringify(window)}::jsonb)`);
    for (let i = 0; i < contacts; i++) {
      await db.execute(sql`INSERT INTO campaign_contacts (campaign_id, user_id, phone_number, contact_name) VALUES
        (${campaignId}, ${userId}, ${phone()}, ${`Mock Contact ${phoneSeq}`})`);
    }
  }
  /** GOOD (healthy, open), CLOSED (healthy, out of hours) and BAD (the window under test). */
  async function seedTrio(badWindow: Record<string, unknown>, badStatus = "running") {
    await reset();
    await campaign(GOOD, TENANT_A, win("UTC"));
    await campaign(CLOSED, TENANT_A, win("UTC", 0, 0), { contacts: 1 });
    await campaign(BAD, TENANT_B, badWindow, { status: badStatus });
  }
  /** contacts of one campaign as "status/attempts", sorted. */
  const state = async (campaignId: string) =>
    (await rows(sql`SELECT status, attempts FROM campaign_contacts WHERE campaign_id = ${campaignId}`))
      .map((r) => `${r.status}/${r.attempts}`)
      .sort();
  const QUEUED2 = ["queued/0", "queued/0"];
  const CLAIMED2 = ["claimed/1", "claimed/1"];
  /** How many of the returned jobs belong to each campaign. */
  const perCampaign = (jobs: Array<{ campaignId: string }>) => {
    const out: Record<string, number> = {};
    for (const j of jobs) out[j.campaignId] = (out[j.campaignId] ?? 0) + 1;
    return out;
  };

  // Every case runs; the failures are listed at the end.
  const failures: string[] = [];
  async function check(name: string, fn: () => Promise<void>) {
    try {
      await fn();
      console.log(`  ok ${name}`);
    } catch (e) {
      failures.push(name);
      const err = e as { message?: string; cause?: { message?: string } };
      const first = String(err?.message ?? e).split("\n")[0].slice(0, 300);
      console.log(`  FAIL ${name}\n       ${first}${err?.cause?.message ? `\n       cause: ${err.cause.message}` : ""}`);
    }
  }

  // Timezones that are neither a zone name nor an abbreviation Postgres
  // knows (label → stored call_window). Not/AZone, Garbage and Jerusalem are
  // the plain "time zone not recognized" error of the old statement.
  const UNUSABLE: Array<[string, Record<string, unknown>]> = [
    ["an unknown Area/Location (Not/AZone)", win("Not/AZone")],
    ["a plain word (Garbage)", win("Garbage")],
    ["a city without its area (Jerusalem)", win("Jerusalem")],
    ["a real zone with a trailing space", win("Asia/Jerusalem ")],
    ["a numeric offset (+02:00)", win("+02:00")],
    ["an empty string", win("")],
  ];

  // 1. The cron claim (every running campaign): the healthy campaign is
  //    claimed, the bad one is not, nothing throws. Then the presence
  //    control: with its timezone corrected, the bad campaign IS claimed.
  for (const [label, badWindow] of UNUSABLE) {
    await check(`cron claim, ${label}: healthy claimed, bad not claimed, no throw; claimed once corrected`, async () => {
      await seedTrio(badWindow);
      const jobs = await claimCampaignJobs(10);
      assert.deepEqual(perCampaign(jobs), { [GOOD]: 2 }, "only the healthy campaign's 2 contacts are returned");
      assert.ok(jobs.every((j) => j.userId === TENANT_A && j.campaignUserId === TENANT_A), "the jobs are tenant A's");
      assert.deepEqual(await state(GOOD), CLAIMED2, "healthy: claimed, 1 attempt each");
      assert.deepEqual(await state(BAD), QUEUED2, "bad timezone: still queued, no attempt counted");
      assert.deepEqual(await state(CLOSED), ["queued/0"], "healthy but out of hours: still queued");

      // Presence control: only the timezone changes.
      await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(call_window, '{timezone}', '"UTC"'::jsonb) WHERE id = ${BAD}`);
      const after = await claimCampaignJobs(10);
      assert.deepEqual(perCampaign(after), { [BAD]: 2 }, "timezone corrected: the 2 contacts are claimed");
      assert.ok(after.every((j) => j.userId === TENANT_B && j.campaignUserId === TENANT_B), "the jobs are tenant B's");
      assert.deepEqual(await state(BAD), CLAIMED2);
      assert.deepEqual(await state(CLOSED), ["queued/0"], "out of hours: still queued after the second claim");
    });
  }

  // 2. A stored window with a null or missing timezone (never threw: stays "not claimed").
  for (const [label, badWindow] of [
    ["a null timezone", win(null)],
    ["no timezone key", withoutTimezone],
  ] as Array<[string, Record<string, unknown>]>) {
    await check(`cron claim, ${label}: healthy claimed, that campaign not claimed, no throw`, async () => {
      await seedTrio(badWindow);
      assert.deepEqual(perCampaign(await claimCampaignJobs(10)), { [GOOD]: 2 });
      assert.deepEqual(await state(BAD), QUEUED2);
    });
  }

  // 3. A claim scoped to ONE campaign (a campaign start).
  await check("scoped claim of the healthy campaign beside a bad one: claimed, no throw", async () => {
    await seedTrio(win("Not/AZone"));
    assert.deepEqual(perCampaign(await claimCampaignJobs(10, { campaignId: GOOD })), { [GOOD]: 2 });
    assert.deepEqual(await state(BAD), QUEUED2);
    assert.deepEqual(await state(CLOSED), ["queued/0"]);
  });
  await check("scoped claim of the bad campaign itself: nothing claimed, no throw; claimed once corrected", async () => {
    await seedTrio(win("Not/AZone"));
    assert.deepEqual(await claimCampaignJobs(10, { campaignId: BAD }), [], "nothing to dial, and no error");
    assert.deepEqual(await state(BAD), QUEUED2);
    assert.deepEqual(await state(GOOD), QUEUED2, "the scope holds: the healthy campaign is not touched");
    await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(call_window, '{timezone}', '"UTC"'::jsonb) WHERE id = ${BAD}`);
    assert.deepEqual(perCampaign(await claimCampaignJobs(10, { campaignId: BAD })), { [BAD]: 2 });
  });
  await check("scoped claim of the out-of-hours campaign: nothing claimed", async () => {
    await seedTrio(win("Not/AZone"));
    assert.deepEqual(await claimCampaignJobs(10, { campaignId: CLOSED }), []);
    assert.deepEqual(await state(CLOSED), ["queued/0"]);
  });

  // 4. A campaign that is NOT running (draft, paused) with a bad timezone.
  for (const status of ["draft", "paused"]) {
    await check(`cron claim beside a ${status} campaign with a bad timezone: healthy claimed, no throw`, async () => {
      await seedTrio(win("Not/AZone"), status);
      assert.deepEqual(perCampaign(await claimCampaignJobs(10)), { [GOOD]: 2 });
      assert.deepEqual(await state(BAD), QUEUED2);
    });
  }

  // 5. Recognised zones keep their meaning. The hour is read from the
  //    database's own now() (the suite's clock), and the case is replayed if
  //    an hour boundary passed while it ran.
  const hourIn = async (zone: string) =>
    Number((await rows(sql`SELECT EXTRACT(HOUR FROM (now() AT TIME ZONE ${zone}))::int AS h`))[0].h);
  const hours = async () => ({ kolkata: await hourIn("Asia/Kolkata"), est: await hourIn("EST"), utc: await hourIn("UTC") });
  const K_NAME = id(0xd1); // Asia/Kolkata, open for the current Kolkata hour only
  const K_LOWER = id(0xd2); // the same zone written asia/kolkata
  const K_AS_UTC = id(0xd3); // the SAME hours read in UTC: never the current hour (Kolkata is UTC+5:30)
  const E_ABBREV = id(0xd4); // the abbreviation EST, open for the current EST hour only
  const K_NEXT = id(0xd5); // Asia/Kolkata, open for the NEXT hour only
  await check("recognised zones: hours read in the campaign's zone (name, lower-case name, abbreviation), as before", async () => {
    for (let attempt = 1; ; attempt++) {
      const before = await hours();
      assert.notEqual(before.kolkata, before.utc, "fixture: the Kolkata hour differs from the UTC hour");
      await reset();
      await campaign(K_NAME, TENANT_A, win("Asia/Kolkata", before.kolkata, before.kolkata + 1));
      await campaign(K_LOWER, TENANT_A, win("asia/kolkata", before.kolkata, before.kolkata + 1));
      await campaign(K_AS_UTC, TENANT_A, win("UTC", before.kolkata, before.kolkata + 1));
      await campaign(E_ABBREV, TENANT_B, win("EST", before.est, before.est + 1));
      await campaign(K_NEXT, TENANT_B, win("Asia/Kolkata", (before.kolkata + 1) % 24, ((before.kolkata + 1) % 24) + 1));
      const jobs = await claimCampaignJobs(50);
      const after = await hours();
      if (JSON.stringify(after) !== JSON.stringify(before) && attempt < 3) continue; // an hour boundary passed: replay
      assert.deepEqual(perCampaign(jobs), { [K_NAME]: 2, [K_LOWER]: 2, [E_ABBREV]: 2 });
      assert.deepEqual(await state(K_AS_UTC), QUEUED2, "the same hours in UTC are not the current hour: not claimed");
      assert.deepEqual(await state(K_NEXT), QUEUED2, "open for the next Kolkata hour only: not claimed");
      break;
    }
  });

  // 6. The claim's other rules are untouched: concurrency per campaign and the batch limit.
  await check("concurrency and limit unchanged beside a bad campaign", async () => {
    await reset();
    await campaign(GOOD, TENANT_A, win("UTC"), { contacts: 3, concurrency: 2 });
    await campaign(BAD, TENANT_B, win("Not/AZone"), { contacts: 3, concurrency: 3 });
    assert.deepEqual(perCampaign(await claimCampaignJobs(10)), { [GOOD]: 2 }, "concurrency 2: 2 of the 3");
    assert.deepEqual(await state(GOOD), ["claimed/1", "claimed/1", "queued/0"]);
    await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(call_window, '{timezone}', '"UTC"'::jsonb) WHERE id = ${BAD}`);
    assert.deepEqual(perCampaign(await claimCampaignJobs(1)), { [BAD]: 1 }, "limit 1: 1 of the 3");
  });

  // 7. NARROWING, a decision to confirm: Postgres also takes a POSIX-style
  //    spec (UTC+2 = two hours WEST of UTC). It cannot be told from garbage
  //    without evaluating it, so the claim no longer dials such a campaign
  //    (before the fix it was dialled). The save refuses it from now on.
  await check("a POSIX-style spec (UTC+2) is not claimed any more; healthy claimed, no throw (narrowing)", async () => {
    await seedTrio(win("UTC+2"));
    assert.deepEqual(perCampaign(await claimCampaignJobs(10)), { [GOOD]: 2 });
    assert.deepEqual(await state(BAD), QUEUED2);
  });

  // 8. The DRY run counts by the claim's own rule: it evaluates the same call
  //    hours in its own statement, so a bad timezone must not stop it either.
  //    The bad campaign's contacts count as held by the call hours.
  for (const [label, badWindow] of UNUSABLE) {
    await check(`dry run, ${label}: no throw, the healthy campaign is counted, the bad one is held by hours`, async () => {
      await seedTrio(badWindow);
      const dry = async () => {
        const r = await dispatchDueJobs(10, "cron", {
          env: { CAMPAIGN_DISPATCH: "dry" },
          claim: async () => { throw new Error("test: dry must not claim"); },
          dial: async () => { throw new Error("test: dry must not dial"); },
        });
        return "wouldDial" in r ? r.wouldDial : undefined;
      };
      assert.deepEqual(await dry(), { campaignsDue: 1, contactsDue: 2, skippedCallHours: 3, skippedConcurrency: 0 });
      // Presence control: only the timezone changes.
      await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(call_window, '{timezone}', '"UTC"'::jsonb) WHERE id = ${BAD}`);
      assert.deepEqual(await dry(), { campaignsDue: 2, contactsDue: 4, skippedCallHours: 1, skippedConcurrency: 0 });
      assert.deepEqual([await state(GOOD), await state(BAD)], [QUEUED2, QUEUED2], "dry claims nothing");
    });
  }

  // 9. A campaign held back for its timezone is never silent: one server log
  //    line names the reason and the campaign ids (no name, number or zone text).
  for (const mode of ["dry", "on"]) {
    await check(`${mode}: a held campaign is logged with its reason; no line once corrected`, async () => {
      await seedTrio(win("UTC+2"));
      const lines: string[] = [];
      const warn = console.warn;
      const tick = async (campaignId?: string) => {
        lines.length = 0;
        console.warn = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
        try {
          await dispatchDueJobs(10, "cron", { env: { CAMPAIGN_DISPATCH: mode }, claim: async () => [] }, { campaignId });
        } finally {
          console.warn = warn;
        }
        return lines.filter((l) => l.includes("invalid_timezone"));
      };
      const line = `[dispatch] campaigns held back: ${JSON.stringify({ reason: "invalid_timezone", campaigns: [BAD] })}`;
      assert.deepEqual(await tick(), [line]);
      assert.deepEqual(await tick(BAD), [line], "a start of that campaign says it too");
      assert.deepEqual(await tick(GOOD), [], "a start of another campaign does not");
      await db.execute(sql`UPDATE campaigns SET call_window = jsonb_set(call_window, '{timezone}', '"UTC"'::jsonb) WHERE id = ${BAD}`);
      assert.deepEqual(await tick(), [], "corrected: no line (the out-of-hours campaign is not one)");
    });
  }

  // 10. Cost, printed only (no threshold): one claim over 40 running campaigns
  //    beside one full read of pg_timezone_names. The claim must stay in the
  //    order of ONE read of that view, not one per campaign.
  await check("cost: 40 running campaigns claimed in one statement (timings printed)", async () => {
    await reset();
    for (let i = 0; i < 40; i++) await campaign(id(0xe00 + i), i % 2 ? TENANT_A : TENANT_B, win(i % 4 === 3 ? "Not/AZone" : "UTC"), { contacts: 1 });
    const t0 = performance.now();
    await rows(sql`SELECT count(*) FROM pg_catalog.pg_timezone_names`);
    const t1 = performance.now();
    const jobs = await claimCampaignJobs(50);
    const t2 = performance.now();
    console.log(`     one read of pg_timezone_names: ${(t1 - t0).toFixed(1)} ms; the claim over 40 campaigns: ${(t2 - t1).toFixed(1)} ms`);
    assert.equal(jobs.length, 30, "30 healthy campaigns claimed, the 10 with a bad timezone left");
  });

  assert.deepEqual(network, { fetch: [], dns: [] }, "nothing tried to leave the process");
  if (failures.length) {
    console.log(`CAMPAIGN TIMEZONE DB TESTS FAILED: ${failures.length} case(s)\n  - ${failures.join("\n  - ")}`);
    process.exit(1);
  }
  console.log("ALL CAMPAIGN TIMEZONE DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
