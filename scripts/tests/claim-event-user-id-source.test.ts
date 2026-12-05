// Source guard (cheap, next to the behavioural DB suite
// scripts/tests/release-event-after-deletion-db.test.ts): the claim cleanup's
// events (lib/connectors/number-claims.ts releaseClaim / retryFailedRelease,
// lib/connectors/numbers.ts cleanupLog / reconcileUnknownClaim) never log
// with the claim's raw `c.userId`: an account deleted before the cleanup
// would make the insert fail (events.user_id is a FK) and the row be lost.
// They go through claimEventUserId.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");

/** The text of every logEvent({ … }) call of a source (up to its closing `});`). */
export function logEventCalls(src: string): string[] {
  const out: string[] = [];
  let i = src.indexOf("logEvent({");
  while (i !== -1) {
    const end = src.indexOf("});", i);
    out.push(src.slice(i, end === -1 ? undefined : end + 3));
    i = src.indexOf("logEvent({", i + 1);
  }
  return out;
}

// Self-check: a planted raw c.userId is seen; the helper's form is not.
assert.equal(logEventCalls(`await logEvent({ event: "x", userId: c.userId, metadata: { a: 1 } });`).filter((t) => /userId:\s*c\.userId/.test(t)).length, 1);
assert.equal(logEventCalls(`await logEvent({ event: "x", userId: owner.userId, metadata: { claimId: c.id, ...owner.metadata } });`).filter((t) => /userId:\s*c\.userId/.test(t)).length, 0);

for (const f of ["lib/connectors/number-claims.ts", "lib/connectors/numbers.ts"]) {
  const src = readFileSync(path.join(ROOT, f), "utf8");
  const raw = logEventCalls(src).filter((t) => /userId:\s*c\.userId/.test(t));
  assert.deepEqual(raw, [], `${f}: a claim event logs with the raw c.userId (use claimEventUserId)`);
}
assert.ok(/const cleanupLog = async[\s\S]{0,300}claimEventUserId\(c\)/.test(readFileSync(path.join(ROOT, "lib/connectors/numbers.ts"), "utf8")), "cleanupLog goes through claimEventUserId");
console.log("ok: no claim cleanup event logs with the raw c.userId; cleanupLog goes through claimEventUserId");
