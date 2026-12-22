// The pure parts of the connector-number daily cap (lib/connectors/number-cap.ts):
// the env parse, the masked number, the alert bodies, the "info" severity.
// The DB behaviour (the window, the 409, the race, the alerts) is
// scripts/tests/connector-number-cap-db.test.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { capHitAlert, connectorNumberDailyCap, setCapAfterCountForTests, DEFAULT_DAILY_CAP, israelDay, israelHour, maskE164, purchaseAlert, purchaseRefusedAlert } from "../../lib/connectors/number-cap";
import { shouldDeliver } from "../../lib/monitoring-rules";

// ── CONNECTOR_NUMBER_DAILY_CAP ──────────────────────────────────────────
const errors: string[] = [];
const realError = console.error;
console.error = (...a: unknown[]) => void errors.push(a.map(String).join(" "));
try {
  assert.equal(DEFAULT_DAILY_CAP, 5);
  assert.equal(connectorNumberDailyCap(undefined), 5, "unset → 5");
  assert.equal(connectorNumberDailyCap(""), 5, "empty → 5");
  assert.equal(errors.length, 0, "unset / empty: no error");
  assert.equal(connectorNumberDailyCap("3"), 3, '"3" → 3');
  assert.equal(connectorNumberDailyCap(" 12 "), 12, "trimmed");
  assert.equal(errors.length, 0, "valid: no error");
  assert.equal(connectorNumberDailyCap("0"), 5, '"0" → the default');
  assert.equal(errors.length, 1, '"0": one console error');
  assert.equal(connectorNumberDailyCap("0"), 5);
  assert.equal(errors.length, 1, "the same bad value again: no second error");
  assert.equal(connectorNumberDailyCap("abc"), 5, '"abc" → the default');
  assert.equal(errors.length, 2, '"abc": one console error');
  for (const bad of ["-2", "2.5", "1e3", "3x"]) assert.equal(connectorNumberDailyCap(bad), 5, `${bad} → the default`);
  assert.ok(errors.every((e) => e.includes("CONNECTOR_NUMBER_DAILY_CAP")), "the error names the variable");
} finally {
  console.error = realError;
}
console.log("ok: CONNECTOR_NUMBER_DAILY_CAP (unset / empty → 5, '3' → 3, '0' / 'abc' / … → 5 + one console error)");

// ── The masked number + the alert bodies ────────────────────────────────
assert.equal(maskE164("+15559720001"), "+*********01");
assert.equal(maskE164("+972355500042"), "+**********42");
const full = "+15559720001";
const p = purchaseAlert({ claimId: "claim-1", accountId: "acct-1", site: "vox", plan: "trial", country: "IL", monthlyUsd: 5.5, e164: full, count: 2, cap: 5 });
assert.deepEqual([p.key, p.subject, p.severity], ["number_purchased:claim-1", "Connector number purchased", "info"]);
assert.deepEqual(p.body.split("\n"), [
  "Account: acct-1",
  "Site: vox",
  "Plan: trial",
  "Country: IL",
  "Price: $5.50 a month",
  "Number: +*********01",
  "Purchases in the last 24 h: 2 / 5",
  "Claim: claim-1",
]);
assert.ok(!p.body.includes(full) && !p.body.includes(full.slice(1, 10)), "never the full number");
assert.ok(!p.body.includes("@"), "no e-mail");
const refused = purchaseRefusedAlert({ claimId: "claim-1", country: "IL", accountId: "acct-1", text: `Twilio purchase 400: {"code": 21631, "message": "mock text about ${full}"}` });
assert.deepEqual([refused.key, refused.severity, refused.dedupMs], ["number_purchase_refused:IL", "warning", 3600_000]);
assert.ok(refused.body.includes("Supplier code: 21631") && !refused.body.includes("mock text") && !refused.body.includes(full), "the code, never the supplier's text");
assert.ok(purchaseRefusedAlert({ claimId: "c", country: "IL", accountId: "a", text: "no json" }).body.includes("Supplier code: none"));
const c = capHitAlert({ hour: "2026-12-03T14", count: 5, cap: 5, accountId: "acct-2", site: "reception" });
assert.deepEqual([c.key, c.severity, c.dedupMs], ["number_cap_hit:2026-12-03T14", "critical", 3600_000], "the cap-hit alert: per hour, deduped 1 h");
assert.ok(c.body.includes("5 / 5") && !c.body.includes("@"));
console.log("ok: the alert bodies (account, site, plan, country, masked number, count / cap; no number, no e-mail)");

// ── The day key (Israel calendar) + the info severity ───────────────────
assert.equal(israelDay(new Date("2026-12-03T21:30:00Z")), "2026-12-03", "23:30 in Israel: still the 3rd");
assert.equal(israelDay(new Date("2026-12-03T22:30:00Z")), "2026-12-04", "00:30 in Israel: the 4th");
assert.equal(israelHour(new Date("2026-12-03T22:30:00Z")), "2026-12-04T00", "00:30 in Israel: hour 00 of the 4th");
assert.equal(israelHour(new Date("2026-12-03T12:05:00Z")), "2026-12-03T14", "14:05 in Israel");
const il = (h: number) => new Date(Date.UTC(2026, 11, 3, h - 2));
assert.equal(shouldDeliver("info", il(12)), true, "info: delivered in the day");
assert.equal(shouldDeliver("info", il(3)), false, "info: waits outside quiet hours, as warning");
assert.equal(shouldDeliver(p.severity, il(3)), false, "a purchase alert at 03:00 waits");
assert.equal(shouldDeliver(c.severity, il(3)), true, "a cap-hit alert at 03:00 is sent (critical)");
console.log("ok: the cap-hit day key (Israel) + 'info' severity");

// ── The test-only seam can't be flipped in production ───────────────────
{
  const env = process.env as Record<string, string | undefined>;
  const prev = env.NODE_ENV;
  try {
    env.NODE_ENV = "production";
    assert.throws(() => setCapAfterCountForTests(async () => {}), /production/, "production: the setter throws");
    assert.throws(() => setCapAfterCountForTests(null), /production/, "production: even the reset throws");
    env.NODE_ENV = "test";
    assert.doesNotThrow(() => setCapAfterCountForTests(async () => {}));
    assert.doesNotThrow(() => setCapAfterCountForTests(null), "the reset");
  } finally {
    if (prev === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = prev;
  }
  // Source guard: only files under scripts/tests name the setter (besides its own module).
  const hits = execFileSync("git", ["grep", "-l", "setCapAfterCountForTests", "--", "."], { encoding: "utf8" }).trim().split("\n").filter(Boolean);
  const outside = hits.filter((f) => f !== "lib/connectors/number-cap.ts" && !f.startsWith("scripts/tests/"));
  assert.deepEqual(outside, [], `the setter is named only under scripts/tests (${hits.join(", ")})`);
  assert.ok(hits.includes("scripts/tests/connector-number-cap-db.test.ts"), "the guard sees the race test (git grep works)");
  assert.ok(!/export const capDeps/.test(readFileSync("lib/connectors/number-cap.ts", "utf8")), "no mutable seam export left");
}
console.log("ok: the test-only seam (throws in production, resettable, called only from scripts/tests)");
console.log("connector-number-cap: ok");
