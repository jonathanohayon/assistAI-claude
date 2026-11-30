// G1a: the pure opening-hours rules (lib/booking-hours.ts), the switch reader
// (lib/booking-hours-switch.ts), the windowed slot grid
// (lib/calendar-conflict.ts freeSlotsInWindow), the spoken messages per
// language, and the `calendarPlaces` projection (lib/booking-hours-config.ts).
// No DB, no network, no clock.
// Run with:  npx tsx scripts/tests/booking-hours.test.ts

import assert from "node:assert/strict";

import {
  calendarPlacesOf,
  checkHours,
  dateInWords,
  nextOpenDates,
  readPlaces,
  refusalMessage,
  refusalResponse,
  resolveCentre,
  validHours,
  weekDayOf,
  type BookingLang,
  type CalendarPlace,
  type MessageInput,
} from "@/lib/booking-hours";
import { calendarPlacesField } from "@/lib/booking-hours-config";
import { bookingHoursApplies, bookingHoursMode } from "@/lib/booking-hours-switch";
import { freeSlotsFromBusy, freeSlotsInWindow } from "@/lib/calendar-conflict";
import { JERUSALEM_TZ, jerusalemToUTCISO, zonedToUTCISO } from "@/lib/tz";

let passed = 0;
// Tests (and section titles) run in order, each awaited, from main().
const queue: Array<() => Promise<void>> = [];
function test(name: string, fn: () => void | Promise<void>) {
  queue.push(async () => {
    await fn();
    passed++;
    console.log(`  ok - ${name}`);
  });
}
const section = (title: string) => queue.push(async () => console.log(title));

const day = (open: boolean, openTime = "09:00", closeTime = "17:00") => ({ open, openTime, closeTime });
// Sun-Thu 09:00-17:00, Fri + Sat closed (the VP's proof place).
const SUN_THU = {
  mon: day(true), tue: day(true), wed: day(true), thu: day(true), fri: day(false), sat: day(false), sun: day(true),
};
const studio = { id: "ctr_studio", name: "Studio Mock", address: "1 Mock Street", hours: SUN_THU };
const annex = { id: "ctr_annex", name: "Annex Mock", address: "2 Mock Street", hours: { ...SUN_THU, fri: day(true, "08:00", "12:00") } };
const biz = (centres: unknown[]) => ({ identity: { name: "Mock", tagline: "", email: "owner@example.com" }, centres, services: [] });
const place = (c: typeof studio): CalendarPlace => ({ id: c.id, name: c.name, hours: c.hours });

const ctx = { today: "2026-11-30", horizonDays: 30 };
const LANGS: BookingLang[] = ["fr", "he", "en"];

section("switch:");

test("BOOKING_HOURS: unset / junk = off; admin; on (case and spaces ignored)", () => {
  assert.equal(bookingHoursMode({}), "off");
  assert.equal(bookingHoursMode({ BOOKING_HOURS: "" }), "off");
  assert.equal(bookingHoursMode({ BOOKING_HOURS: "yes" }), "off");
  assert.equal(bookingHoursMode({ BOOKING_HOURS: " Admin " }), "admin");
  assert.equal(bookingHoursMode({ BOOKING_HOURS: "ON" }), "on");
});

test("applies: off never; admin only to admins; on to everyone", () => {
  assert.deepEqual(
    (["off", "admin", "on"] as const).map((m) => [bookingHoursApplies(m, false), bookingHoursApplies(m, true)]),
    [[false, false], [false, true], [true, true]],
  );
});

section("place resolution:");

test("no places → none, whatever the body says (today's behaviour)", () => {
  for (const body of [{}, { location: "Studio Mock" }, { location_id: "ctr_studio" }, { location_id: "zzz" }]) {
    assert.deepEqual(resolveCentre(body, readPlaces(biz([]))), { kind: "none" });
    assert.deepEqual(resolveCentre(body, readPlaces(null)), { kind: "none" });
    assert.deepEqual(resolveCentre(body, readPlaces({})), { kind: "none" });
  }
});

test("location_id first: a known id wins over the name", () => {
  const r = resolveCentre({ location_id: "ctr_annex", location: "Studio Mock" }, readPlaces(biz([studio, annex])));
  assert.equal(r.kind === "place" && r.place.id, "ctr_annex");
});

test("an unknown id and another account's id are the SAME unknown_location", () => {
  const places = readPlaces(biz([studio]));
  assert.deepEqual(resolveCentre({ location_id: "ctr_nope" }, places), { kind: "unknown_location" });
  assert.deepEqual(resolveCentre({ location_id: "ctr_other_account" }, places), { kind: "unknown_location" });
});

test("the exact name the worker sends in `location` (trimmed)", () => {
  const r = resolveCentre({ location: "  Annex Mock " }, readPlaces(biz([studio, annex])));
  assert.equal(r.kind === "place" && r.place.id, "ctr_annex");
});

test("single place: chosen when nothing (or an unmatched name) is given", () => {
  for (const body of [{}, { location: null }, { location: "Somewhere else" }, { center: "legacy" }]) {
    const r = resolveCentre(body, readPlaces(biz([studio])));
    assert.equal(r.kind === "place" && r.place.id, "ctr_studio", JSON.stringify(body));
  }
});

test("several places, none given (or no match) → location_required", () => {
  for (const body of [{}, { location: null }, { location: "Somewhere else" }, { location_id: "" }]) {
    assert.deepEqual(resolveCentre(body, readPlaces(biz([studio, annex]))), { kind: "location_required" });
  }
});

test("invalid hours: close <= open, malformed time, missing day, non-boolean open → invalid", () => {
  const bad = [
    { ...SUN_THU, mon: day(true, "17:00", "09:00") },
    { ...SUN_THU, mon: day(true, "09:00", "09:00") },
    { ...SUN_THU, tue: day(true, "9h", "17:00") },
    { ...SUN_THU, wed: day(true, "09:00", "24:00") },
    (() => { const h: Record<string, unknown> = { ...SUN_THU }; delete h.sun; return h; })(),
    { ...SUN_THU, thu: { open: "yes", openTime: "09:00", closeTime: "17:00" } },
    "Mon-Fri 9-5",
    null,
  ];
  for (const hours of bad) {
    assert.equal(validHours(hours), false, JSON.stringify(hours));
    const r = resolveCentre({}, readPlaces(biz([{ ...studio, hours }])));
    assert.equal(r.kind, "invalid", JSON.stringify(hours));
  }
  // A closed day may carry any times.
  assert.equal(validHours({ ...SUN_THU, fri: { open: false, openTime: "x", closeTime: "y" } }), true);
});

test("entries without a string id or name are skipped", () => {
  assert.deepEqual(readPlaces(biz([{ name: "No id", hours: SUN_THU }, { id: "x", hours: SUN_THU }, 3, null])), []);
});

section("hours:");

test("weekday of a civil date", () => {
  assert.deepEqual(["2026-11-29", "2026-11-30", "2026-12-04", "2026-12-05"].map(weekDayOf), ["sun", "mon", "fri", "sat"]);
});

test("VP proof: Friday → closed_day + the place's next open dates", () => {
  assert.deepEqual(checkHours(place(studio), "2026-12-04", "10:00", 30, ctx), {
    code: "closed_day",
    date: "2026-12-04",
    nextDates: ["2026-12-06", "2026-12-07", "2026-12-08"],
  });
  // Availability (no time) on a closed day: the same refusal.
  assert.equal(checkHours(place(studio), "2026-12-05", null, 30, ctx)?.code, "closed_day");
});

test("VP proof: 18:00 and 22:00 → outside_hours with the day's window; Tuesday 10:00 → accepted", () => {
  for (const t of ["18:00", "22:00", "08:30", "17:00"]) {
    assert.deepEqual(checkHours(place(studio), "2026-12-01", t, 30, ctx), {
      code: "outside_hours", date: "2026-12-01", open: "09:00", close: "17:00",
    }, t);
  }
  assert.equal(checkHours(place(studio), "2026-12-01", "10:00", 60, ctx), null);
  assert.equal(checkHours(place(studio), "2026-12-01", "09:00", 30, ctx), null);
  // The whole service must end by closing time.
  assert.equal(checkHours(place(studio), "2026-12-01", "16:30", 30, ctx), null);
  assert.equal(checkHours(place(studio), "2026-12-01", "16:30", 60, ctx)?.code, "outside_hours");
});

test("next open dates: that place's own days, never before today, within the horizon", () => {
  assert.deepEqual(nextOpenDates(place(annex), "2026-12-03", "2026-11-30", 3, 30), ["2026-12-04", "2026-12-06", "2026-12-07"]);
  assert.deepEqual(nextOpenDates(place(studio), "2026-11-01", "2026-11-30", 2, 30), ["2026-11-30", "2026-12-01"]);
  const never = { ...place(studio), hours: { ...SUN_THU, sun: day(false), mon: day(false), tue: day(false), wed: day(false), thu: day(false) } };
  assert.deepEqual(nextOpenDates(never, "2026-12-01", "2026-11-30", 3, 30), []);
});

section("slots:");

const NOW0 = 0;
const at = (d: string, t: string) => new Date(jerusalemToUTCISO(d, `${t}:00`)).getTime();

test("zonedToUTCISO(Jerusalem) == jerusalemToUTCISO (winter and summer)", () => {
  for (const [d, t] of [["2026-12-01", "09:00:00"], ["2026-07-01", "22:30:00"], ["2026-03-27", "02:30:00"]]) {
    assert.equal(zonedToUTCISO(d, t, JERUSALEM_TZ), jerusalemToUTCISO(d, t));
  }
});

test("window 09:00-17:00: the 30-min grid clipped to the hours, busy slots removed", () => {
  const win = { open: "09:00", close: "17:00", tz: JERUSALEM_TZ };
  const slots = freeSlotsInWindow("2026-12-01", 60, [{ s: at("2026-12-01", "11:00"), e: at("2026-12-01", "12:00") }], NOW0, win);
  assert.equal(slots[0], "09:00");
  assert.equal(slots[slots.length - 1], "16:00");
  assert.ok(!slots.includes("10:30") && !slots.includes("11:00") && !slots.includes("11:30"));
  assert.ok(slots.includes("10:00") && slots.includes("12:00"));
});

test("window off the grid (09:15-12:45): starts on :00 / :30 inside it", () => {
  const slots = freeSlotsInWindow("2026-12-01", 30, [], NOW0, { open: "09:15", close: "12:45", tz: JERUSALEM_TZ });
  assert.deepEqual(slots, ["09:30", "10:00", "10:30", "11:00", "11:30", "12:00"]);
});

test("window 09:00-18:00 gives exactly today's slots", () => {
  const busy = [{ s: at("2026-12-01", "13:00"), e: at("2026-12-01", "14:30") }];
  assert.deepEqual(
    freeSlotsInWindow("2026-12-01", 60, busy, NOW0, { open: "09:00", close: "18:00", tz: JERUSALEM_TZ }),
    freeSlotsFromBusy("2026-12-01", 60, busy, NOW0),
  );
});

test("a window wider than 09-18 (07:00-21:00) offers its early and late slots", () => {
  const slots = freeSlotsInWindow("2026-12-01", 30, [], NOW0, { open: "07:00", close: "21:00", tz: JERUSALEM_TZ });
  assert.equal(slots[0], "07:00");
  assert.equal(slots[slots.length - 1], "20:30");
});

section("messages:");

const SAMPLES: MessageInput[] = [
  { code: "unknown_location" },
  { code: "location_required", names: ["Studio Mock", "Annex Mock"] },
  { code: "outside_hours", date: "2026-12-01", open: "09:00", close: "17:30" },
  { code: "closed_day", date: "2026-12-04", nextDates: ["2026-12-06", "2026-12-07", "2026-12-08"] },
  { code: "closed_day", date: "2026-12-04", nextDates: [] },
];

test("dates read out in words, per language", () => {
  assert.equal(dateInWords("2026-12-01", "fr"), "mardi 1er décembre");
  assert.equal(dateInWords("2026-12-06", "fr"), "dimanche 6 décembre");
  assert.equal(dateInWords("2026-12-01", "en"), "Tuesday December 1st");
  assert.equal(dateInWords("2026-12-22", "en"), "Tuesday December 22nd");
  assert.equal(dateInWords("2026-12-11", "en"), "Friday December 11th");
  assert.equal(dateInWords("2026-12-01", "he"), "יום שלישי 1 בדצמבר");
});

test("exact texts per language", () => {
  const closed = SAMPLES[3];
  assert.equal(
    refusalMessage(closed, "fr"),
    "Nous sommes fermés le vendredi 4 décembre. Prochains jours d'ouverture : dimanche 6 décembre, lundi 7 décembre et mardi 8 décembre.",
  );
  assert.equal(
    refusalMessage(closed, "en"),
    "We are closed on Friday December 4th. Our next opening days are Sunday December 6th, Monday December 7th and Tuesday December 8th.",
  );
  assert.equal(refusalMessage(closed, "he"), "אנחנו סגורים ביום שישי 4 בדצמבר. ימי הפעילות הבאים: יום ראשון 6 בדצמבר, יום שני 7 בדצמבר ויום שלישי 8 בדצמבר.");
  const out = SAMPLES[2];
  assert.equal(refusalMessage(out, "fr"), "Ce créneau est en dehors de nos horaires : le mardi 1er décembre, nous sommes ouverts de 9 h à 17 h 30.");
  assert.equal(refusalMessage(out, "en"), "That time is outside our opening hours: on Tuesday December 1st we are open from 9 AM to 5:30 PM.");
  assert.equal(refusalMessage(out, "he"), "השעה הזו מחוץ לשעות הפעילות שלנו: ביום שלישי 1 בדצמבר אנחנו פתוחים מ-9:00 עד 17:30.");
  assert.equal(refusalMessage(SAMPLES[1], "fr"), "Nous avons plusieurs établissements : Studio Mock et Annex Mock. Lequel souhaitez-vous ?");
});

test("every message: no code, no id, no 7+ digit run, no ISO date; one per language, all different", () => {
  for (const s of SAMPLES) {
    const texts = LANGS.map((l) => refusalMessage(s, l));
    assert.equal(new Set(texts).size, 3, s.code);
    for (const t of texts) {
      assert.ok(t.length > 10, t);
      assert.doesNotMatch(t, /\d{7,}/, t);
      assert.doesNotMatch(t, /\d{4}-\d{2}-\d{2}/, t);
      assert.doesNotMatch(t, /unknown_location|location_required|outside_hours|closed_day|ctr_|_/, t);
    }
  }
});

test("a place name holding a 7+ digit run is never spoken (names dropped)", () => {
  for (const l of LANGS) {
    const t = refusalMessage({ code: "location_required", names: ["Studio Mock", "Branch 5551234567"] }, l);
    assert.doesNotMatch(t, /\d/, t);
    assert.doesNotMatch(t, /Studio Mock/, t);
  }
});

test("response bodies: codes, statuses, extra fields; no 7+ digit run anywhere in the JSON", () => {
  const r = SAMPLES.map((s) => refusalResponse(s, "fr"));
  assert.deepEqual(r.map((x) => [x.status, x.body.error, Object.keys(x.body).join(",")]), [
    [400, "unknown_location", "error,message"],
    [409, "location_required", "error,message"],
    [409, "outside_hours", "error,message,open,close"],
    [409, "closed_day", "error,message,next_dates"],
    [409, "closed_day", "error,message,next_dates"],
  ]);
  assert.deepEqual(r[3].body.next_dates, ["2026-12-06", "2026-12-07", "2026-12-08"]);
  for (const l of LANGS) for (const s of SAMPLES) assert.doesNotMatch(JSON.stringify(refusalResponse(s, l).body), /\d{7,}/);
});

section("calendarPlaces:");

const alerts: string[] = [];
const alert = async (a: { key: string }) => {
  alerts.push(a.key);
};

test("projection: id, name, hours ONLY (no address, no e-mail), days mon..sun", () => {
  const out = calendarPlacesOf(biz([{ ...studio, extra: "x" }]));
  assert.deepEqual(out, [{ id: "ctr_studio", name: "Studio Mock", hours: { mon: SUN_THU.mon, tue: SUN_THU.tue, wed: SUN_THU.wed, thu: SUN_THU.thu, fri: SUN_THU.fri, sat: SUN_THU.sat, sun: SUN_THU.sun } }]);
  assert.doesNotMatch(JSON.stringify(out), /address|Mock Street|example\.com|email/);
  assert.deepEqual(Object.keys(out[0].hours!), ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
});

test("field: absent when off, when the switch does not apply, when no place; present otherwise", () => {
  const b = biz([studio]);
  const base = { userId: "u-mock", business: b, alert };
  assert.deepEqual(calendarPlacesField({ ...base, role: "admin", mode: "off" }), {});
  assert.deepEqual(calendarPlacesField({ ...base, role: "user", mode: "admin" }), {});
  assert.deepEqual(calendarPlacesField({ ...base, role: "admin", mode: "on", business: biz([]) }), {});
  assert.deepEqual(calendarPlacesField({ ...base, role: "admin", mode: "on", business: null }), {});
  assert.equal(calendarPlacesField({ ...base, role: "admin", mode: "admin" }).calendarPlaces?.length, 1);
  assert.equal(calendarPlacesField({ ...base, role: "user", mode: "on" }).calendarPlaces?.length, 1);
  assert.deepEqual(alerts, []);
});

test("field: no place (no business, no centres key, an EMPTY centres list) → ABSENT under every value, never []", () => {
  for (const business of [null, {}, biz([]), { centres: [] }, { centres: [{ name: "No id" }] }]) {
    for (const mode of ["off", "admin", "on"] as const) {
      for (const role of ["admin", "user"]) {
        const f = calendarPlacesField({ userId: "u-mock", role, business, alert, mode });
        assert.deepEqual(f, {}, `${mode} ${role} ${JSON.stringify(business)}`);
        // As spread into the payload: the raw JSON never holds the key.
        assert.doesNotMatch(JSON.stringify({ features: {}, ...f, updatedAt: "*" }), /calendarPlaces/);
      }
    }
  }
});

test("field: invalid hours → served with hours null + one invalid-hours alert key", async () => {
  const f = calendarPlacesField({ userId: "u-mock", role: "admin", mode: "on", business: biz([{ ...studio, hours: "bad" }]), alert });
  assert.deepEqual(f, { calendarPlaces: [{ id: "ctr_studio", name: "Studio Mock", hours: null }] });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(alerts.splice(0), ["booking_hours_invalid:u-mock"]);
});

test("field fail-open: a throw in the projection → key omitted + one failed alert, never a throw", async () => {
  const hostile = { get centres(): unknown { throw new Error("boom"); } };
  assert.deepEqual(calendarPlacesField({ userId: "u-mock", role: "admin", mode: "on", business: hostile, alert }), {});
  // An alert sink that throws synchronously changes nothing either.
  const throwing = () => { throw new Error("sink down"); };
  assert.deepEqual(calendarPlacesField({ userId: "u-mock", role: "admin", mode: "on", business: hostile, alert: throwing }), {});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(alerts.splice(0), ["booking_hours_failed:u-mock"]);
});

async function main() {
  for (const run of queue) await run();
  console.log(`\n${passed} passed`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
