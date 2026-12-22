// A dispatcher that finds another one claiming yields its turn
// (lib/campaigns/claim.ts: one dispatcher at a time). What the dispatcher
// (lib/campaigns/dispatch.ts) then does: nothing dialled, NO tick recorded,
// and a result that says so. No database here: DATABASE_URL is removed, so a
// tick write is seen as the dispatcher's own "tick logging failed" line.
// DB proof of the lock itself: bash scripts/campaign-claim-concurrency-db.sh
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

delete process.env.DATABASE_URL;

async function main() {
  const { claimSkipped, skippedClaim, CLAIM_LOCK_KEY } = await import("../../lib/campaigns/claim");
  const { dispatchDueJobs } = await import("../../lib/campaigns/dispatch");

  // ── The marker ──────────────────────────────────────────────────────────
  const yielded = skippedClaim();
  assert.deepEqual(yielded, [], "a yielded turn is an empty claim");
  assert.equal(claimSkipped(yielded), true);
  assert.equal(claimSkipped([]), false, "an ordinary empty claim (nothing due) is not a yielded turn");
  assert.equal(claimSkipped(skippedClaim()), true, "every yielded turn is its own array");
  assert.notEqual(skippedClaim(), skippedClaim());
  assert.ok(Number.isSafeInteger(CLAIM_LOCK_KEY), "the lock key is exact as a JS number");

  // ── The dispatcher ──────────────────────────────────────────────────────
  const errors: string[] = [];
  const logs: string[] = [];
  const realError = console.error;
  const realLog = console.log;
  console.error = (...a: unknown[]) => void errors.push(a.map(String).join(" "));
  console.log = (...a: unknown[]) => void logs.push(a.map(String).join(" "));
  let dials = 0;
  const deps = (claim: () => ReturnType<typeof skippedClaim>) => ({
    env: { CAMPAIGN_DISPATCH: "on" },
    claim: (async () => claim()) as never,
    dial: (async () => {
      dials++;
      return {} as never;
    }) as never,
  });
  let skippedCron: unknown;
  let skippedStart: unknown;
  let plain: unknown;
  let ticksOnSkip = 0;
  let ticksOnPlain = 0;
  try {
    skippedCron = await dispatchDueJobs(10, "cron", deps(skippedClaim));
    skippedStart = await dispatchDueJobs(3, "start", deps(skippedClaim), { campaignId: "00000000-0000-4000-8000-0000000000c1" });
    ticksOnSkip = errors.filter((e) => e.includes("tick logging failed")).length;
    // Contrast: an ordinary empty claim is a turn TAKEN, its tick is recorded
    // (here: attempted, and it fails for want of a database).
    plain = await dispatchDueJobs(10, "cron", deps(() => []));
    ticksOnPlain = errors.filter((e) => e.includes("tick logging failed")).length;
  } finally {
    console.error = realError;
    console.log = realLog;
  }
  assert.deepEqual(skippedCron, { claimed: 0, dialed: 0, failed: 0, skipped: "claim_busy" }, "a yielded cron tick");
  assert.deepEqual(skippedStart, { claimed: 0, dialed: 0, failed: 0, skipped: "claim_busy" }, "a yielded campaign start");
  assert.equal(dials, 0, "nothing dialled");
  assert.equal(ticksOnSkip, 0, "a yielded turn records no tick (it never reaches the database)");
  assert.deepEqual(
    logs.filter((l) => l.includes("turn yielded")),
    ["[dispatch] turn yielded (cron): another dispatcher is claiming", "[dispatch] turn yielded (start): another dispatcher is claiming"],
    "one line per yielded turn, its source only",
  );
  assert.deepEqual(plain, { claimed: 0, dialed: 0, failed: 0 }, "nothing due: the result is exactly as before (no `skipped` key)");
  assert.equal(ticksOnPlain, 1, "presence control: a turn taken with nothing due does record its tick");

  // ── Source guards on the claim ──────────────────────────────────────────
  const src = readFileSync("lib/campaigns/claim.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const tx = src.indexOf("db.transaction(");
  const lock = src.indexOf("pg_try_advisory_xact_lock(");
  const lockEnd = src.indexOf("`);", lock);
  const claim = src.indexOf("WITH reaped AS (");
  assert.ok(tx > 0 && lock > tx && lockEnd > lock && claim > lockEnd, "one transaction: the try-lock is a statement of its own, BEFORE the claim statement");
  assert.doesNotMatch(src, /pg_advisory_xact_lock\(|pg_advisory_lock\(/, "never a waiting lock, never a session lock");
  assert.match(src, /isolationLevel: "read committed"/, "the claim's snapshot is taken after the lock");
  assert.doesNotMatch(src.slice(tx), /\bdb\.execute\(/, "every statement of the claim runs on the transaction's connection");
  assert.equal((src.match(/AND cc\.status = 'queued'/g) ?? []).length, 2, "the two status re-checks are still there");

  console.log("ok: a yielded turn dials nothing, records no tick and says so; the lock is tried before the claim, in one transaction");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
