// The account's time zone in the reception company sheet: when it shows, when
// it proposes the device's zone, and what it asks before a save.
// No network. Run with:  npx tsx scripts/tests/reception-time-zone.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createTranslator } from "next-intl";

import { clocksDiffer, dismissKey, loadBookings, loadZone, searchZones, within, zoneCity, zoneOptions, zoneText, zoneToPropose } from "../../components/bricks/knowledge/time-zone-ui";

const NOW = Date.UTC(2026, 11, 22, 12);
const answer = (status: number, body: unknown) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

async function main() {
  // The row exists only when the server gives the account its zone.
  assert.equal(await loadZone(answer(200, { timeZone: null, effective: "Asia/Jerusalem" })), "Asia/Jerusalem");
  for (const [s, b] of [[403, { error: "time_zone_not_editable" }], [401, {}], [500, "<html>"], [200, {}]] as const) assert.equal(await loadZone(answer(s, b)), null, `${s}`);
  assert.equal(await loadZone(async () => { throw new Error("offline"); }), null);

  // The number: anything but a clear one = unknown, never « none ».
  const asked: string[] = [];
  assert.equal(await loadBookings(async (u) => (asked.push(u), new Response('{"upcomingBookings":3}'))), 3);
  assert.deepEqual(asked, ["/api/account/time-zone?bookings=1"]);
  assert.equal(await loadBookings(answer(200, { upcomingBookings: 0 })), 0);
  for (const b of [{ upcomingBookings: null }, {}, { upcomingBookings: "0" }, { upcomingBookings: -1 }, "x"]) assert.equal(await loadBookings(answer(200, b)), null, JSON.stringify(b));
  assert.equal(await loadBookings(answer(500, { upcomingBookings: 0 })), null);
  assert.equal(await within(new Promise(() => {}), 5), null, "a slow calendar never blocks the save");
  assert.equal(await within(Promise.resolve(2), 1000), 2);

  // Another time at any moment of the year, not only today.
  assert.equal(clocksDiffer("Europe/Paris", "Europe/Brussels", NOW), false);
  assert.equal(clocksDiffer("Europe/Paris", "Asia/Jerusalem", NOW), true);
  assert.equal(clocksDiffer("Europe/Paris", "Africa/Lagos", NOW), true, "the same today, not in summer");
  assert.equal(clocksDiffer("Europe/Athens", "Asia/Jerusalem", NOW), true, "a few days apart in spring");
  assert.equal(clocksDiffer("Not/AZone", "Asia/Jerusalem", NOW), true, "unreadable: warn");

  assert.equal(zoneToPropose("Europe/Paris", "Asia/Jerusalem", false, NOW), "Europe/Paris");
  assert.equal(zoneToPropose("Europe/Paris", "Asia/Jerusalem", true, NOW), null);
  for (const d of ["Asia/Jerusalem", "UTC", "Etc/GMT+3", "", undefined]) assert.equal(zoneToPropose(d, "Asia/Jerusalem", false, NOW), null, `${d}`);
  assert.equal(zoneToPropose("Europe/Brussels", "Europe/Paris", false, NOW), null);
  assert.notEqual(dismissKey("Europe/Paris", "Asia/Jerusalem"), dismissKey("Europe/London", "Asia/Jerusalem"));

  assert.match(zoneText("Europe/Paris", "fr"), /^Paris, heure d.Europe centrale$/);
  assert.match(zoneText("Asia/Jerusalem", "he"), /^ירושלים, שעון ישראל$/);
  assert.equal(zoneText("Europe/London", "fr"), "Londres, Royaume-Uni");
  assert.equal(zoneText("America/New_York", "en"), "New York, Eastern Time");
  for (const zone of Intl.supportedValuesOf("timeZone")) for (const l of ["fr", "en", "he"]) assert.doesNotMatch(zoneCity(zone, l), /[/_]/, zone);
  const options = zoneOptions(["Asia/Jerusalem", "Europe/London", "Europe/Paris", "America/New_York"], "fr");
  const found = (q: string) => searchZones(options, q).map((o) => o.zone);
  assert.deepEqual(found("paris"), ["Europe/Paris"]);
  assert.deepEqual(found("heure d'israel"), ["Asia/Jerusalem"]);
  assert.deepEqual(found("royaume-uni"), ["Europe/London"]);
  assert.deepEqual(found("new york"), ["America/New_York"]);
  assert.deepEqual(found("America/New_York"), ["America/New_York"]);
  assert.deepEqual(found("londres"), ["Europe/London"]);
  assert.equal(found("").length, 4);
  assert.deepEqual(found("zzz"), []);

  // The warning, in the three languages: a number, one alone, unknown.
  for (const locale of ["fr", "en", "he"] as const) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
    const t = createTranslator({ locale, messages, namespace: "KnowledgeBrick.timeZone" }) as unknown as (k: string, v?: Record<string, unknown>) => string;
    assert.match(t("booked", { n: 4 }), /^4 /, locale);
    assert.notEqual(t("booked", { n: 1 }), t("booked", { n: 4 }).replace("4", "1"), `${locale}: singular`);
    assert.doesNotMatch(t("booked", { n: 1 }) + t("booked", { n: 2 }) + t("bookedUnknown"), /[{}#]/, locale);
    for (const e of ["pick", "invalid", "signed_out", "forbidden", "generic"]) assert.ok(messages.KnowledgeBrick.timeZone.errors[e], `${locale} ${e}`);
  }

  // One account, one row: the receptionist's sheet, never for an admin viewing a customer.
  const brick = readFileSync("components/bricks/knowledge/KnowledgeBrick.tsx", "utf8");
  assert.match(brick, /accountRow=\{kind === "inbound" && !asUserId \? <TimeZoneRow \/> : undefined\}/);
  assert.equal(brick.split("<TimeZoneRow").length, 2);
  // Both ways to save (the list, the proposal) go through the same question.
  const row = readFileSync("components/bricks/knowledge/TimeZoneRow.tsx", "utf8");
  assert.match(row, /ask\(choice\)/);
  assert.match(row, /ask\(proposed\)/);
  assert.deepEqual([...row.matchAll(/(?:void|return) save\((.*?)\)/g)].map((m) => m[1]), ["next", "next", "warning.zone"]);

  console.log("reception-time-zone: OK");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
