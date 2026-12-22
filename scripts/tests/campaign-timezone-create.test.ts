// A campaign's call-window timezone at CREATE, and the rule itself
// (lib/campaigns/validate.ts: isCampaignTimezone, planCallWindow): only a real
// IANA zone name is stored; anything else is a 400 invalid_timezone, never a
// silent replacement. The PATCH side is in campaign-timezone-save.test.ts,
// the claim's own guard in campaign-timezone-db.
// Run with:  npx tsx scripts/tests/campaign-timezone-create.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { DEFAULT_CALL_WINDOW } from "../../lib/campaigns/constants";
import { isCampaignTimezone, normalizeCallWindow, planCallWindow } from "../../lib/campaigns/validate";

const REFUSAL = { ok: false, status: 400, body: { error: "invalid_timezone", field: "callWindow" } };
const win = (timezone: unknown) => ({ timezone, days: [0, 1, 2, 3, 4], startHour: 9, endHour: 18, respectDnc: true });

const GOOD = [
  "Asia/Jerusalem",
  "Europe/Paris",
  "America/New_York",
  "America/Argentina/Buenos_Aires",
  "Asia/Kolkata",
  "Etc/GMT+2",
  "Etc/UTC",
  "UTC",
  "utc",
  "europe/paris",
];
const BAD = [
  "Not/AZone",
  "Mars/Phobos",
  "Garbage",
  "Jerusalem",
  " Not/AZone ",
  "Asia/Jerusalem/",
  "/Asia/Jerusalem",
  "+02:00",
  "-0500",
  "UTC+2",
  "GMT-3",
  "<+03>-3",
  "EST",
  "CET",
  "GMT",
  "Israel",
  "Z",
  "",
  `Asia/${"x".repeat(80)}`,
];

// Spaces around a real zone: not a zone name, but the create drops them.
const PADDED = ["Asia/Jerusalem ", " Asia/Jerusalem"];

// 1. The rule.
for (const z of GOOD) assert.equal(isCampaignTimezone(z), true, z);
for (const z of BAD) assert.equal(isCampaignTimezone(z), false, JSON.stringify(z));
for (const z of PADDED) assert.equal(isCampaignTimezone(z), false, `${JSON.stringify(z)}: the rule itself is strict`);
for (const z of [undefined, null, 42, {}, ["Asia/Jerusalem"]]) assert.equal(isCampaignTimezone(z), false, String(z));
assert.equal(isCampaignTimezone(DEFAULT_CALL_WINDOW.timezone), true, "the default zone passes its own rule");
// The shape is what keeps these out: JavaScript itself accepts them, and
// Postgres refuses them or reads them differently.
for (const z of ["+02:00", "EST", "CET", "GMT", "Israel"])
  assert.doesNotThrow(() => new Intl.DateTimeFormat("en-US", { timeZone: z }), `fixture: Intl accepts ${z}`);
console.log("  ok isCampaignTimezone: Area/Location names Intl knows and UTC; no offset, abbreviation, POSIX spec, one-word name or padding");

// 2. Create: a bad timezone → 400, nothing to store.
for (const z of BAD.filter((b) => b !== "")) assert.deepEqual(planCallWindow(win(z)), REFUSAL, JSON.stringify(z));
console.log("  ok planCallWindow: a timezone that is not an IANA zone → 400 invalid_timezone");

// 3. Create: a real zone → the normalized window, the zone as sent.
for (const z of GOOD) {
  const p = planCallWindow(win(z));
  assert.deepEqual(p, { ok: true, callWindow: { timezone: z, days: [0, 1, 2, 3, 4], startHour: 9, endHour: 18, respectDnc: true } }, z);
}
for (const z of PADDED) {
  const p = planCallWindow(win(z));
  assert.equal(p.ok && p.callWindow.timezone, "Asia/Jerusalem", JSON.stringify(z));
}
// No window, or no timezone in it (absent, empty, not a string): the default zone, as before.
assert.deepEqual(planCallWindow(undefined), { ok: true, callWindow: { ...DEFAULT_CALL_WINDOW } });
assert.deepEqual(planCallWindow("x"), { ok: true, callWindow: { ...DEFAULT_CALL_WINDOW } });
for (const none of [undefined, "", 42, null]) {
  const p = planCallWindow(win(none));
  assert.equal(p.ok && p.callWindow.timezone, DEFAULT_CALL_WINDOW.timezone, String(none));
}
console.log("  ok planCallWindow: real zones stored as sent, spaces around them dropped; no timezone → the default zone");

// 4. normalizeCallWindow itself keeps the text (it also reads the STORED
//    value when a PATCH is planned: a bad stored zone must stay different
//    from its correction, or it could never be corrected).
assert.equal(normalizeCallWindow(win("Not/AZone")).timezone, "Not/AZone");
assert.equal(normalizeCallWindow(win("x".repeat(80))).timezone, "x".repeat(64));
console.log("  ok normalizeCallWindow: the timezone text is kept (64 characters), never replaced");

// 5. The create route stores planCallWindow's window and answers its 400.
const route = readFileSync(path.resolve(__dirname, "../../app/api/dashboard/campaigns/route.ts"), "utf8");
assert.match(route, /const callWindow = planCallWindow\(body\.callWindow\);\s+if \(!callWindow\.ok\) return NextResponse\.json\(callWindow\.body, \{ status: callWindow\.status \}\);/);
assert.match(route, /callWindow: callWindow\.callWindow,/);
assert.doesNotMatch(route, /normalizeCallWindow/, "the create route never stores an unchecked window");
assert.ok(
  route.indexOf("planCallWindow(body.callWindow)") < route.indexOf(".insert(campaigns)"),
  "the refusal comes before the insert: nothing is written",
);
console.log("  ok POST /api/dashboard/campaigns: planCallWindow before the insert, its window stored");

console.log("ALL CAMPAIGN TIMEZONE CREATE TESTS PASSED");
