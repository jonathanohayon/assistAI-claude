// Unit tests for the failed-dial rule (lib/campaigns/dispatch.ts): how long a
// contact waits after a dial that failed on our side, and when it stops.
// No database. DB proof through the real dispatcher: campaign-dial-failure-db.
// Run with:  npx tsx scripts/tests/campaign-dial-failure-backoff.test.ts
import assert from "node:assert/strict";

// Nothing leaves the process: any fetch fails the test.
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

async function main() {
  const { DIAL_FAILURE_BACKOFF_STEP_MINUTES, DIAL_FAILURE_MAX_ATTEMPTS, dialFailureBackoffMinutes } = await import(
    "../../lib/campaigns/dispatch"
  );

  // The two numbers of the rule.
  assert.equal(DIAL_FAILURE_MAX_ATTEMPTS, 3);
  assert.equal(DIAL_FAILURE_BACKOFF_STEP_MINUTES, 5);

  // attempts = tries so far, the failed one included (the claim counts it).
  assert.equal(dialFailureBackoffMinutes(1), 5, "after the 1st failed dial: 5 minutes");
  assert.equal(dialFailureBackoffMinutes(2), 10, "after the 2nd failed dial: 10 minutes");
  assert.equal(dialFailureBackoffMinutes(3), null, "after the 3rd failed dial: no next try");
  // A relaunched contact keeps its attempts: already past the maximum.
  for (const n of [4, 5, 50]) assert.equal(dialFailureBackoffMinutes(n), null, `attempts ${n}: no next try`);

  // Never a zero or negative wait (attempts is at least 1 after a claim).
  for (const n of [0, -1, Number.NaN]) assert.equal(dialFailureBackoffMinutes(n), 5, `attempts ${n}: treated as 1`);
  assert.equal(dialFailureBackoffMinutes(2.9), 10, "a fraction is truncated");

  // Every wait is a positive whole number of minutes, growing with each try.
  let previous = 0;
  for (let n = 1; n < DIAL_FAILURE_MAX_ATTEMPTS; n++) {
    const m = dialFailureBackoffMinutes(n);
    assert.ok(m !== null && Number.isInteger(m) && m > previous, `attempts ${n}: ${m} min, longer than the try before`);
    previous = m;
  }

  console.log("ok campaign dial failure backoff: 5 min, 10 min, then stop at 3 tries");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
