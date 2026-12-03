// The pure parts of the connector-number daily cap (lib/connectors/number-cap.ts):
// the env parse, the masked number, the alert bodies, the "info" severity.
// The DB behaviour (the window, the 409, the race, the alerts) is
// scripts/tests/connector-number-cap-db.test.ts.
import assert from "node:assert/strict";

import { capHitAlert, connectorNumberDailyCap, DEFAULT_DAILY_CAP, israelDay, maskE164, purchaseAlert } from "../../lib/connectors/number-cap";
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
const p = purchaseAlert({ claimId: "claim-1", accountId: "acct-1", site: "vox", plan: "trial", country: "IL", e164: full, count: 2, cap: 5 });
assert.deepEqual([p.key, p.subject, p.severity], ["number_purchased:claim-1", "Connector number purchased", "info"]);
assert.deepEqual(p.body.split("\n"), [
  "Account: acct-1",
  "Site: vox",
  "Plan: trial",
  "Country: IL",
  "Number: +*********01",
  "Purchases in the last 24 h: 2 / 5",
  "Claim: claim-1",
]);
assert.ok(!p.body.includes(full) && !p.body.includes(full.slice(1, 10)), "never the full number");
assert.ok(!p.body.includes("@"), "no e-mail");
const c = capHitAlert({ day: "2026-12-03", count: 5, cap: 5, accountId: "acct-2", site: "reception" });
assert.deepEqual([c.key, c.severity], ["number_cap_hit:2026-12-03", "warning"]);
assert.ok(c.body.includes("5 / 5") && !c.body.includes("@"));
console.log("ok: the alert bodies (account, site, plan, country, masked number, count / cap; no number, no e-mail)");

// ── The day key (Israel calendar) + the info severity ───────────────────
assert.equal(israelDay(new Date("2026-12-03T21:30:00Z")), "2026-12-03", "23:30 in Israel: still the 3rd");
assert.equal(israelDay(new Date("2026-12-03T22:30:00Z")), "2026-12-04", "00:30 in Israel: the 4th");
const il = (h: number) => new Date(Date.UTC(2026, 11, 3, h - 2));
assert.equal(shouldDeliver("info", il(12)), true, "info: delivered in the day");
assert.equal(shouldDeliver("info", il(3)), false, "info: waits outside quiet hours, as warning");
console.log("ok: the cap-hit day key (Israel) + 'info' severity");
console.log("connector-number-cap: ok");
