// The website scan's rate limit (lib/website-scan/scan-limits.ts) through the
// shared limiter's pure decision (lib/rate-limit-db-core.ts), at FIXED
// instants (epoch ms, independent of TZ): 5 scans per account per rolling
// hour; the 6th refused with a Retry-After that ends with the window; the
// window's end frees exactly one; another account is unaffected; the global
// cap (100 per hour) holds across accounts.
// The DB path (the route, admins counted on the target) is
// scripts/tests/vox-reception-routes-db.test.ts.
// Run with:  npx tsx scripts/tests/website-scan-limits.test.ts
import assert from "node:assert/strict";

import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { WEBSITE_SCAN_LIMITS } from "../../lib/website-scan/scan-limits";

assert.deepEqual({ ...WEBSITE_SCAN_LIMITS }, { bucket: "website_scan", windowMs: 3_600_000, perAccount: 5, global: 100 });
const rule = WEBSITE_SCAN_LIMITS;
const T0 = Date.parse("2026-12-07T10:00:00.000Z");
const MIN = 60_000;
const A = "account-a-mock";
const B = "account-b-mock";

let ledger: RateLimitLedger = {};
const hit = (account: string, at: number) => {
  const { result, next } = decideRateLimit(ledger, account, at, rule);
  ledger = next;
  return result;
};

// 5 within the window pass (one every 10 minutes from T0).
for (let i = 0; i < 5; i++) assert.deepEqual(hit(A, T0 + i * 10 * MIN), { ok: true }, `scan ${i + 1}`);
// The 6th, 50 min after the first: refused until the first leaves the window (10 min).
assert.deepEqual(hit(A, T0 + 50 * MIN), { ok: false, scope: "account", retryAfterSec: 600 });
// Another account is unaffected.
assert.deepEqual(hit(B, T0 + 50 * MIN), { ok: true });
// One ms before the first scan's window ends: still refused.
assert.equal(hit(A, T0 + 60 * MIN - 1).ok, false);
// At the window's end exactly: the first scan has left; one passes, the next is refused.
assert.deepEqual(hit(A, T0 + 60 * MIN), { ok: true });
assert.deepEqual(hit(A, T0 + 60 * MIN + 1), { ok: false, scope: "account", retryAfterSec: 600 });
// Two hours later the account has its full 5 again.
for (let i = 0; i < 5; i++) assert.equal(hit(A, T0 + 3 * 60 * MIN + i).ok, true);
assert.equal(hit(A, T0 + 3 * 60 * MIN + 5).ok, false);

// The global cap: 100 scans across 20 accounts in the hour, the 101st (a new account) refused.
ledger = {};
for (let a = 0; a < 20; a++) for (let i = 0; i < 5; i++) assert.equal(hit(`acct-${a}`, T0 + a * 1000 + i).ok, true);
const g = hit("acct-new", T0 + 30 * MIN);
assert.equal(g.ok, false);
assert.equal(!g.ok && g.scope, "global");

console.log("website-scan-limits: 5 per account per hour, window end frees one, global 100 per hour");
