// A campaign's call-window timezone at SAVE (PATCH): a changed call window
// whose timezone is not a real IANA zone is refused with 400 invalid_timezone
// and nothing is applied, through the route's own plan
// (lib/campaigns/patch-plan.ts, planCappedCampaignPatch). Never a silent
// replacement by another zone: the campaign would call at the wrong hours.
// A stored bad value that is re-sent unchanged does not block the other
// fields, and it can always be corrected.
// Run with:  npx tsx scripts/tests/campaign-timezone-save.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { planCappedCampaignPatch } from "../../lib/campaigns/patch-plan";
import { isInvalidTimezone, planCallWindow } from "../../lib/campaigns/validate";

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
  " Not/AZone ", // spaces around a value that is still not a zone
  "Asia/ Jerusalem", // a space inside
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

// 2b. Spaces around a real zone are dropped (create and edit).
for (const spaced of [" Asia/Jerusalem", "Asia/Jerusalem ", "\tAsia/Jerusalem\n"]) {
  const p = planCappedCampaignPatch(campaignWith(win("Pacific/Auckland")), draftBody(win(spaced)));
  assert.equal(p.ok && (p.changes.callWindow as { timezone: string }).timezone, "Asia/Jerusalem", JSON.stringify(spaced));
  const c = planCallWindow(win(spaced));
  assert.equal(c.ok && c.callWindow.timezone, "Asia/Jerusalem", JSON.stringify(spaced));
  // Stored with its spaces from before this check: the same draft re-sent
  // repairs it (never read as "no change"), a running campaign included.
  const fix = planCappedCampaignPatch(campaignWith(win(spaced), "running"), draftBody(win(spaced)));
  assert.equal(fix.ok && (fix.changes.callWindow as { timezone: string } | undefined)?.timezone, "Asia/Jerusalem", JSON.stringify(spaced));
}
// ... but a finished campaign cannot be edited: its stored spaces must not turn
// a rename (whole draft re-sent) into a refused change.
for (const status of ["completed", "archived"])
  assert.deepEqual(planCappedCampaignPatch(campaignWith(win("Asia/Jerusalem "), status), draftBody(win("Asia/Jerusalem "))), { ok: true, changes: {} }, status);
// A JSON body that is not an object changes nothing, as before.
for (const odd of [5, "x", true])
  assert.deepEqual(planCappedCampaignPatch(campaignWith(win("Asia/Jerusalem")), odd as never), { ok: true, changes: {} }, String(odd));
console.log("  ok spaces around a real zone: dropped at create and at edit, a stored one is repaired");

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

// 6. The screen says what to enter, in every language it has.
{
  assert.equal(isInvalidTimezone(400, REFUSAL.body), true);
  for (const [status, body] of [[409, REFUSAL.body], [400, { error: "too_many_fields", field: "extractionSchema" }], [400, null], [400, "invalid_timezone"]] as const)
    assert.equal(isInvalidTimezone(status, body), false);
  for (const lang of ["en", "fr", "he"]) {
    const m = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8")).DashboardCampaigns.windowTimezoneInvalid;
    assert.match(m, /Europe\/Paris/, `${lang}: an example`);
  }
  const ws = readFileSync("app/[locale]/dashboard/campaigns/campaigns-workspace.tsx", "utf8");
  assert.match(ws, /isInvalidTimezone\(400, [^\n]*\n[^\n]*\n\s*setSaveError\(t\("windowTimezoneInvalid"\)\)/, "shown in the save error line");
}
console.log("  ok the refusal is shown in our words, with an example, in en, fr and he");

console.log("ALL CAMPAIGN TIMEZONE SAVE TESTS PASSED");
