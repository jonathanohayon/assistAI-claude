// A campaign's call-window timezone at SAVE (PATCH): a changed call window
// whose timezone is not a real IANA zone is refused with 400 invalid_timezone
// and nothing is applied, through the route's own plan
// (lib/campaigns/patch-plan.ts, planCappedCampaignPatch). Never a silent
// replacement by another zone: the campaign would call at the wrong hours.
// A stored bad value that is re-sent unchanged does not block the other
// fields, and it can always be corrected.
// Run with:  npx tsx scripts/tests/campaign-timezone-save.test.ts

import assert from "node:assert/strict";

import { planCappedCampaignPatch } from "../../lib/campaigns/patch-plan";

const REFUSAL = { ok: false, status: 400, body: { error: "invalid_timezone", field: "callWindow" } };

const win = (timezone: unknown, endHour = 18) => ({ timezone, days: [0, 1, 2, 3, 4], startHour: 9, endHour, respectDnc: true });
const campaignWith = (callWindow: unknown, status = "draft") => ({
  status,
  goalPreset: "custom",
  objective: "Mock objective",
  successCriteria: "",
  agentId: null,
  extractionSchema: [],
  concurrency: 2,
  fromNumber: "",
  callWindow,
});
// The workspace sends the whole draft on every save.
const draftBody = (callWindow: unknown, extra: Record<string, unknown> = {}) => ({
  name: "Mock campaign",
  goalPreset: "custom",
  objective: "Mock objective",
  successCriteria: "",
  agentId: null,
  extractionSchema: [],
  concurrency: 2,
  fromNumber: "",
  callWindow,
  ...extra,
});

// 1. Not a real IANA zone → 400, nothing applied. The claim's SQL would not
//    recognise most of these; the others mean something else to Postgres
//    than to JavaScript (an abbreviation is a fixed offset there, a
//    POSIX-style spec has its sign reversed).
for (const bad of [
  "Not/AZone", // unknown Area/Location
  "Mars/Phobos",
  "Garbage", // a plain word
  "Jerusalem", // a city without its area
  "Asia/Jerusalem ", // trailing space
  " Asia/Jerusalem",
  "+02:00", // a numeric offset (JavaScript accepts it)
  "UTC+2", // POSIX-style spec (Postgres accepts it, two hours WEST)
  "EST", // abbreviations and one-word legacy names (JavaScript accepts them)
  "CET",
  "GMT",
  "Israel",
  "Asia/Jerusalem; DROP TABLE campaigns",
  `Asia/${"x".repeat(80)}`, // over the 64 characters kept
]) {
  for (const status of ["draft", "paused", "running"]) {
    assert.deepEqual(
      planCappedCampaignPatch(campaignWith(win("Asia/Jerusalem"), status), draftBody(win(bad))),
      REFUSAL,
      `${JSON.stringify(bad)} on a ${status} campaign`,
    );
  }
}
console.log("  ok a changed call window with a timezone that is not an IANA zone: 400 invalid_timezone (draft, paused, running)");

// 2. Real zones are accepted and stored as sent.
for (const good of [
  "Asia/Jerusalem",
  "Europe/Paris",
  "America/New_York",
  "America/Argentina/Buenos_Aires", // three parts
  "Asia/Kolkata",
  "Etc/GMT+2", // an IANA name, not an offset
  "Etc/UTC",
  "UTC",
  "europe/paris", // zone names are case-insensitive, in JavaScript and in Postgres
]) {
  const p = planCappedCampaignPatch(campaignWith(win("Pacific/Auckland"), "running"), draftBody(win(good)));
  assert.equal(p.ok, true, good);
  assert.deepEqual(p.ok && Object.keys(p.changes), ["callWindow"], good);
  assert.equal(p.ok && (p.changes.callWindow as { timezone: string }).timezone, good, `${good} stored as sent`);
}
console.log("  ok real IANA zones (2 or 3 parts, Etc/…, UTC, any letter case): accepted, stored as sent");

// 3. No timezone in the body (absent, empty, not a string): the default zone, as before.
for (const none of [undefined, "", 42, null]) {
  const p = planCappedCampaignPatch(campaignWith(win("Europe/Paris")), draftBody(win(none)));
  assert.equal(p.ok && (p.changes.callWindow as { timezone: string }).timezone, "Asia/Jerusalem", String(none));
}
console.log("  ok no timezone in the body: the default zone, as before");

// 4. A bad value ALREADY stored (from before this check):
const legacy = (status = "draft") => campaignWith(win("Not/AZone"), status);
//    re-sent unchanged with the rest of the draft → not refused, not rewritten;
{
  const p = planCappedCampaignPatch(legacy(), draftBody(win("Not/AZone"), { objective: "Mock objective, edited" }));
  assert.deepEqual(p, { ok: true, changes: { objective: "Mock objective, edited" } });
  assert.deepEqual(planCappedCampaignPatch(legacy("running"), draftBody(win("Not/AZone"))), { ok: true, changes: {} });
}
//    corrected → applied (draft, paused and running: the call window is live-editable);
for (const status of ["draft", "paused", "running"]) {
  const p = planCappedCampaignPatch(legacy(status), draftBody(win("Asia/Jerusalem")));
  assert.equal(p.ok && (p.changes.callWindow as { timezone: string }).timezone, "Asia/Jerusalem", status);
}
//    the default zone picked explicitly is a correction too (the stored bad
//    value is never read as "already the default");
{
  const p = planCappedCampaignPatch(legacy(), draftBody(win("")));
  assert.equal(p.ok && (p.changes.callWindow as { timezone: string }).timezone, "Asia/Jerusalem");
}
//    the window edited but the bad timezone kept → refused;
assert.deepEqual(planCappedCampaignPatch(legacy(), draftBody(win("Not/AZone", 20))), REFUSAL);
//    replaced by another bad value → refused.
assert.deepEqual(planCappedCampaignPatch(legacy("running"), draftBody(win("Also/Wrong"))), REFUSAL);
console.log("  ok a stored bad timezone: unchanged re-send passes untouched, a correction applies, an edited window keeping it is refused");

// 5. The status rules still come first: a running campaign's other fields → 409, as before.
assert.deepEqual(
  planCappedCampaignPatch(campaignWith(win("Asia/Jerusalem"), "running"), draftBody(win("Not/AZone"), { concurrency: 5 })),
  { ok: false, error: "pause_to_edit", fields: ["concurrency"] },
);
console.log("  ok status rules first: pause_to_edit unchanged");

console.log("ALL CAMPAIGN TIMEZONE SAVE TESTS PASSED");
