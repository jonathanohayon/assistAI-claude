// G1b: the calendar routes (availability, list-dates, book, reschedule) under
// the BOOKING_HOURS switch, each value:
//   off   → no account read, byte-identical answers and Google calls to an
//           account with no place (today's behaviour);
//   admin → enforced only for role=admin accounts;
//   on    → every account.
// The VP's proof cases (admin account, one place Sun–Thu 09:00–17:00): a
// Friday → closed_day + next dates; 18:00 → outside_hours + the window;
// Tuesday 10:00 → accepted; 22:00 → refused. The no-oracle 400 (unknown id
// and another account's id: the same bytes), location_required, the spoken
// messages per language, fail-open (throw injection → today's behaviour + one
// alert per account per day, never a 500).
//
// The handlers run for real, outside Next, as the worker (internal secret +
// tenant phone). Google is an in-memory fake that records every call; the
// account read and the admin alert are injected (no DB); outbound HTTP is
// blocked. Mock data only.
// Run with:  npx tsx scripts/tests/booking-hours-routes.test.ts

import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";

import { NextRequest } from "next/server";

const SECRET = "test-internal-secret";
process.env.INTERNAL_SECRET = SECRET;
delete process.env.DATABASE_URL;
delete process.env.BOOKING_HOURS;

// Frozen clock: Monday 2026-11-30 10:00 in Jerusalem (08:00 UTC).
const FIXED = Date.UTC(2026, 10, 30, 8, 0, 0);
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(FIXED);
    else super(...(args as [number]));
  }
  static now() {
    return FIXED;
  }
}
globalThis.Date = FixedDate as DateConstructor;

const deny = (() => {
  throw new Error("outbound request blocked in test");
}) as typeof http.request;
for (const m of [http, https]) {
  m.request = deny;
  m.get = deny as unknown as typeof http.get;
}
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`outbound fetch blocked in test: ${String(input)}`);
}) as typeof fetch;

type Body = Record<string, unknown>;
type Call = { api: string; args: unknown };

const day = (open: boolean, openTime = "09:00", closeTime = "17:00") => ({ open, openTime, closeTime });
const SUN_THU = { mon: day(true), tue: day(true), wed: day(true), thu: day(true), fri: day(false), sat: day(false), sun: day(true) };
const STUDIO = { id: "ctr_studio", name: "Studio Mock", address: "1 Mock Street", hours: SUN_THU };
const ANNEX = { id: "ctr_annex", name: "Annex Mock", address: "2 Mock Street", hours: { ...SUN_THU, fri: day(true, "08:00", "12:00") } };
const biz = (centres: unknown[]) => ({ identity: { name: "Mock", tagline: "", email: "owner@example.com" }, centres, services: [] });

// Accounts by dialled number (+1555 mock numbers).
const ACCOUNTS: Record<string, { phone: string; role: string; primaryLanguage: string; business: unknown }> = {
  "u-admin": { phone: "+15555550101", role: "admin", primaryLanguage: "fr", business: biz([STUDIO]) },
  "u-tenant": { phone: "+15555550102", role: "user", primaryLanguage: "en", business: biz([STUDIO]) },
  "u-noplace": { phone: "+15555550103", role: "admin", primaryLanguage: "he", business: biz([]) },
  "u-multi": { phone: "+15555550104", role: "admin", primaryLanguage: "he", business: biz([STUDIO, ANNEX]) },
  "u-invalid": { phone: "+15555550105", role: "admin", primaryLanguage: "fr", business: biz([{ ...STUDIO, hours: { ...SUN_THU, mon: day(true, "17:00", "09:00") } }]) },
  "u-other": { phone: "+15555550106", role: "admin", primaryLanguage: "fr", business: biz([{ ...STUDIO, id: "ctr_other_account" }]) },
};
const byPhone = Object.fromEntries(Object.entries(ACCOUNTS).map(([id, a]) => [a.phone, id]));

let calls: Call[] = [];
function fakeGoogle(userId: string) {
  const rec = (api: string, data: (args: unknown) => unknown) => async (args: unknown) => {
    calls.push({ api, args });
    return { data: data(args) };
  };
  // One 11:00–11:30 booking every day.
  const list = (args: unknown) => {
    const { timeMin, timeMax } = args as { timeMin: string; timeMax: string };
    const items: unknown[] = [];
    for (let i = 0; i < 45; i++) {
      const d = new RealDate(RealDate.UTC(2026, 10, 28 + i)).toISOString().slice(0, 10);
      const ev = { id: `b-${d}`, summary: "Busy", start: { dateTime: `${d}T11:00:00+02:00` }, end: { dateTime: `${d}T11:30:00+02:00` } };
      const s = new RealDate(ev.start.dateTime).getTime();
      const e = new RealDate(ev.end.dateTime).getTime();
      if (s < new RealDate(timeMax).getTime() && e > new RealDate(timeMin).getTime()) items.push(ev);
    }
    return { items };
  };
  const existing = {
    id: "evt-1",
    summary: "RDV — Mock Client",
    start: { dateTime: "2026-12-01T12:00:00+02:00" },
    end: { dateTime: "2026-12-01T12:30:00+02:00" },
  };
  return {
    calendar: {
      events: {
        list: rec("list", list),
        insert: rec("insert", () => ({ id: "evt-new", htmlLink: "https://calendar.example.com/evt-new" })),
        get: rec("get", () => existing),
        patch: rec("patch", () => existing),
      },
    },
    sheets: {},
    calendarId: "cal-mock",
    sheetId: "sheet-mock",
  };
}

const ROUTE = {
  availability: "../../app/api/calendar/availability/route",
  "list-dates": "../../app/api/calendar/list-dates/route",
  book: "../../app/api/calendar/book/route",
  reschedule: "../../app/api/calendar/reschedule/route",
} as const;
type RouteName = keyof typeof ROUTE;
type Mode = "off" | "admin" | "on";
type Outcome = { status: number; text: string; json: Body; google: Call[] };

async function post(route: RouteName, user: string, body: Body, mode: Mode): Promise<Outcome> {
  if (mode === "off") delete process.env.BOOKING_HOURS;
  else process.env.BOOKING_HOURS = mode;
  calls = [];
  const { POST } = await import(ROUTE[route]);
  const res: Response = await POST(
    new NextRequest(`https://example.test/api/calendar/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": SECRET, "x-tenant-phone": ACCOUNTS[user].phone },
      body: JSON.stringify(body),
    }),
  );
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Body, google: JSON.parse(JSON.stringify(calls)) };
}

const BOOK = { name: "Mock Client", phone: "+15555550123", duration: 30, location: null };
// One request per route at a given date (+ time): what the agent sends.
const bodyFor = (route: RouteName, date: string, time = "10:00"): Body =>
  route === "availability"
    ? { date, duration: 30, location: null }
    : route === "list-dates"
      ? { after: date, count: 3, duration: 30, location: null }
      : route === "book"
        ? { ...BOOK, date, time }
        : { eventId: "evt-1", newDate: date, newTime: time, location: null };
const ROUTES = Object.keys(ROUTE) as RouteName[];

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  const google = await import("../../lib/google");
  const deps = google.agentCallerDeps as unknown as Record<string, unknown>;
  deps.auth = async () => null;
  deps.resolveTenantByPhone = async (phone: string) => (byPhone[phone] ? { user: { id: byPhone[phone] } } : null);
  deps.getTenantGoogleClients = async (userId: string) => (ACCOUNTS[userId] ? fakeGoogle(userId) : null);

  const load = await import("../../lib/booking-hours-load");
  const reads: string[] = [];
  const alerts: string[] = [];
  const realLoad = async (userId: string) => {
    reads.push(userId);
    const a = ACCOUNTS[userId];
    return a ? { role: a.role, primaryLanguage: a.primaryLanguage, business: a.business } : null;
  };
  load.bookingHoursDeps.loadAccount = realLoad;
  load.bookingHoursDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  // ── VP proof cases ──────────────────────────────────────────────────────
  console.log("VP proof cases (admin account, one place Sun–Thu 09:00–17:00, BOOKING_HOURS=admin):");

  await test("book on a Friday → 409 closed_day + that place's next open dates, nothing written", async () => {
    const r = await post("book", "u-admin", bodyFor("book", "2026-12-04", "10:00"), "admin");
    assert.equal(r.status, 409);
    assert.deepEqual(r.json, {
      error: "closed_day",
      message:
        "Nous sommes fermés le vendredi 4 décembre. Prochains jours d'ouverture : dimanche 6 décembre, lundi 7 décembre et mardi 8 décembre.",
      next_dates: ["2026-12-06", "2026-12-07", "2026-12-08"],
    });
    assert.deepEqual(r.google, [], "no Google call at all");
  });

  await test("book at 18:00 → 409 outside_hours + the day's window", async () => {
    const r = await post("book", "u-admin", bodyFor("book", "2026-12-01", "18:00"), "admin");
    assert.equal(r.status, 409);
    assert.deepEqual(r.json, {
      error: "outside_hours",
      message: "Ce créneau est en dehors de nos horaires : le mardi 1er décembre, nous sommes ouverts de 9 h à 17 h.",
      open: "09:00",
      close: "17:00",
    });
    assert.deepEqual(r.google, []);
  });

  await test("book Tuesday 10:00 → 200, the event written with the place's name", async () => {
    const r = await post("book", "u-admin", bodyFor("book", "2026-12-01", "10:00"), "admin");
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.success, true);
    assert.equal(r.json.location, "Studio Mock");
    const ins = r.google.find((c) => c.api === "insert")!.args as { requestBody: { summary: string } };
    assert.equal(ins.requestBody.summary, "RDV Studio Mock — Mock Client");
  });

  await test("book at 22:00 → REFUSED (409 outside_hours); with the switch off it is confirmed, as on main", async () => {
    const r = await post("book", "u-admin", bodyFor("book", "2026-12-01", "22:00"), "admin");
    assert.equal(r.status, 409);
    assert.equal(r.json.error, "outside_hours");
    assert.ok(!r.google.some((c) => c.api === "insert"));
    const off = await post("book", "u-admin", bodyFor("book", "2026-12-01", "22:00"), "off");
    assert.equal(off.status, 200);
    assert.equal(off.json.success, true);
  });

  await test("a service running past closing (16:30 + 60 min) → outside_hours", async () => {
    const r = await post("book", "u-admin", { ...bodyFor("book", "2026-12-01", "16:30"), duration: 60 }, "admin");
    assert.equal(r.status, 409);
    assert.equal(r.json.error, "outside_hours");
  });

  // ── Each route ──────────────────────────────────────────────────────────
  console.log("routes:");

  await test("availability: Friday → closed_day; Tuesday → the 30-min grid inside 09:00–17:00, the 11:00 booking removed", async () => {
    const fri = await post("availability", "u-admin", bodyFor("availability", "2026-12-04"), "admin");
    assert.equal(fri.status, 409);
    assert.equal(fri.json.error, "closed_day");
    assert.deepEqual(fri.json.next_dates, ["2026-12-06", "2026-12-07", "2026-12-08"]);
    const tue = await post("availability", "u-admin", bodyFor("availability", "2026-12-01"), "admin");
    assert.equal(tue.status, 200);
    const slots = tue.json.available_slots as string[];
    assert.equal(slots[0], "09:00");
    assert.equal(slots[slots.length - 1], "16:30");
    assert.ok(!slots.includes("11:00") && !slots.includes("17:00"));
    assert.equal(tue.json.location, "Studio Mock");
  });

  await test("list-dates: only the place's open days (no Fri / Sat)", async () => {
    const r = await post("list-dates", "u-admin", { after: "2026-12-03", count: 4, duration: 30, location: null }, "admin");
    assert.equal(r.status, 200, r.text);
    assert.deepEqual((r.json.dates as { date: string }[]).map((d) => d.date), ["2026-12-03", "2026-12-06", "2026-12-07", "2026-12-08"]);
    const fri = await post("list-dates", "u-admin", { after: "2026-12-04", count: 1, duration: 30, location: null }, "admin");
    assert.equal(fri.json.requested_date_open, false);
    // Off: Friday is listed, as today.
    const off = await post("list-dates", "u-admin", { after: "2026-12-04", count: 1, duration: 30, location: null }, "off");
    assert.equal(off.json.requested_date_open, true);
  });

  await test("reschedule: Friday → closed_day, 18:00 → outside_hours, Tuesday 14:00 → 200; nothing patched when refused", async () => {
    const fri = await post("reschedule", "u-admin", bodyFor("reschedule", "2026-12-04", "10:00"), "admin");
    assert.equal(fri.status, 409);
    assert.equal(fri.json.error, "closed_day");
    assert.ok(!fri.google.some((c) => c.api === "patch"));
    const late = await post("reschedule", "u-admin", bodyFor("reschedule", "2026-12-01", "18:00"), "admin");
    assert.equal(late.status, 409);
    assert.deepEqual([late.json.error, late.json.open, late.json.close], ["outside_hours", "09:00", "17:00"]);
    assert.ok(!late.google.some((c) => c.api === "patch"));
    const ok = await post("reschedule", "u-admin", bodyFor("reschedule", "2026-12-01", "14:00"), "admin");
    assert.equal(ok.status, 200, ok.text);
    assert.ok(ok.google.some((c) => c.api === "patch"));
  });

  await test("the existing past (400) and overlap (409 slot_conflict) answers are unchanged, overlap alternatives inside the hours", async () => {
    const past = await post("book", "u-admin", bodyFor("book", "2026-11-29", "10:00"), "admin");
    const pastOff = await post("book", "u-admin", bodyFor("book", "2026-11-29", "10:00"), "off");
    assert.equal(past.status, 400);
    assert.equal(past.text, pastOff.text);
    const clash = await post("book", "u-admin", bodyFor("book", "2026-12-01", "11:00"), "admin");
    assert.equal(clash.status, 409);
    assert.equal(clash.json.error, "slot_conflict");
    const alt = clash.json.available_slots as string[];
    assert.equal(alt[alt.length - 1], "16:30");
  });

  // ── Switch values ───────────────────────────────────────────────────────
  console.log("switch values:");

  // Friday 22:00: refused by the hours under the switch, accepted today.
  const PROBE = { date: "2026-12-04", time: "22:00" };

  await test("off: no account read, every route byte-identical (body + Google calls) to a no-place account under on", async () => {
    for (const route of ROUTES) {
      reads.length = 0;
      const off = await post(route, "u-admin", bodyFor(route, PROBE.date, PROBE.time), "off");
      assert.deepEqual(reads, [], `${route}: no read when off`);
      const noPlace = await post(route, "u-noplace", bodyFor(route, PROBE.date, PROBE.time), "on");
      assert.equal(off.status, noPlace.status, route);
      assert.equal(off.text, noPlace.text, route);
      assert.deepEqual(off.google, noPlace.google, route);
      assert.ok(off.status === 200, `${route}: today's behaviour accepts ${off.status} ${off.text}`);
    }
  });

  await test("admin: a non-admin account with a place is today's behaviour (byte-identical to off)", async () => {
    for (const route of ROUTES) {
      const admin = await post(route, "u-tenant", bodyFor(route, PROBE.date, PROBE.time), "admin");
      const off = await post(route, "u-tenant", bodyFor(route, PROBE.date, PROBE.time), "off");
      assert.equal(admin.text, off.text, route);
      assert.deepEqual(admin.google, off.google, route);
    }
  });

  await test("admin and on: the admin account is enforced on every route; on: the non-admin too (in English)", async () => {
    for (const [user, mode] of [["u-admin", "admin"], ["u-admin", "on"], ["u-tenant", "on"]] as const) {
      for (const route of ROUTES) {
        const r = await post(route, user, bodyFor(route, PROBE.date, PROBE.time), mode);
        if (route === "list-dates") {
          assert.equal(r.json.requested_date_open, false, `${user} ${mode} ${route}`);
        } else {
          assert.equal(r.status, 409, `${user} ${mode} ${route}`);
          assert.equal(r.json.error, "closed_day");
        }
      }
    }
    const en = await post("book", "u-tenant", bodyFor("book", "2026-12-04", "10:00"), "on");
    assert.equal(
      en.json.message,
      "We are closed on Friday December 4th. Our next opening days are Sunday December 6th, Monday December 7th and Tuesday December 8th.",
    );
  });

  await test("a no-place account under on: byte-identical to off on every route (several probes)", async () => {
    for (const route of ROUTES) {
      for (const [d, t] of [["2026-12-04", "22:00"], ["2026-12-01", "10:00"], ["2026-12-01", "11:00"], ["2026-11-29", "10:00"]]) {
        const on = await post(route, "u-noplace", { ...bodyFor(route, d, t), location_id: "ctr_studio" }, "on");
        const off = await post(route, "u-noplace", { ...bodyFor(route, d, t), location_id: "ctr_studio" }, "off");
        assert.equal(on.text, off.text, `${route} ${d} ${t}`);
        assert.deepEqual(on.google, off.google, `${route} ${d} ${t}`);
      }
    }
  });

  // ── Places ──────────────────────────────────────────────────────────────
  console.log("places:");

  await test("no oracle: an unknown id and another account's id → the SAME 400 bytes on every route", async () => {
    for (const route of ROUTES) {
      const unknown = await post(route, "u-multi", { ...bodyFor(route, "2026-12-01"), location_id: "ctr_nope" }, "on");
      const other = await post(route, "u-multi", { ...bodyFor(route, "2026-12-01"), location_id: "ctr_other_account" }, "on");
      assert.equal(unknown.status, 400, route);
      assert.equal(unknown.text, other.text, route);
      assert.deepEqual(unknown.json, { error: "unknown_location", message: "לא מצאתי את המקום הזה בין הסניפים שלנו. באיזה סניף תרצו?" });
      assert.deepEqual(unknown.google, []);
      assert.deepEqual(other.google, []);
    }
  });

  await test("several places, none given → 409 location_required on every route (he)", async () => {
    for (const route of ROUTES) {
      const r = await post(route, "u-multi", bodyFor(route, "2026-12-01"), "on");
      assert.equal(r.status, 409, route);
      assert.deepEqual(r.json, { error: "location_required", message: "יש לנו כמה סניפים: Studio Mock ו-Annex Mock. באיזה סניף תרצו?" });
    }
  });

  await test("several places: the place by id or by the exact name the worker sends; each its own hours", async () => {
    const byId = await post("book", "u-multi", { ...bodyFor("book", "2026-12-04", "09:00"), location_id: "ctr_annex" }, "on");
    assert.equal(byId.status, 200, byId.text);
    assert.equal(byId.json.location, "Annex Mock");
    const byName = await post("book", "u-multi", { ...bodyFor("book", "2026-12-04", "09:00"), location: "Annex Mock" }, "on");
    assert.equal(byName.status, 200);
    const studioFri = await post("book", "u-multi", { ...bodyFor("book", "2026-12-04", "09:00"), location: "Studio Mock" }, "on");
    assert.equal(studioFri.status, 409);
    assert.equal(studioFri.json.error, "closed_day");
    assert.equal(
      studioFri.json.message,
      "אנחנו סגורים ביום שישי 4 בדצמבר. ימי הפעילות הבאים: יום ראשון 6 בדצמבר, יום שני 7 בדצמבר ויום שלישי 8 בדצמבר.",
    );
    const annexLate = await post("book", "u-multi", { ...bodyFor("book", "2026-12-04", "12:00"), location_id: "ctr_annex" }, "on");
    assert.deepEqual([annexLate.json.error, annexLate.json.open, annexLate.json.close], ["outside_hours", "08:00", "12:00"]);
  });

  await test("an old-worker body (no location key) on a single-place account is enforced too", async () => {
    const r = await post("book", "u-admin", { name: "Mock Client", phone: "+15555550123", date: "2026-12-04", time: "10:00", center: "legacy" }, "on");
    assert.equal(r.status, 409);
    assert.equal(r.json.error, "closed_day");
  });

  await test("every refusal body: no 7+ digit run, no id in the message", async () => {
    const bodies: Body[] = [];
    for (const user of ["u-admin", "u-tenant", "u-multi"]) {
      for (const route of ROUTES) {
        for (const [d, t] of [["2026-12-04", "10:00"], ["2026-12-01", "20:00"]]) {
          bodies.push((await post(route, user, bodyFor(route, d, t), "on")).json);
          bodies.push((await post(route, user, { ...bodyFor(route, d, t), location_id: "ctr_x9" }, "on")).json);
        }
      }
    }
    const refusals = bodies.filter((b) => typeof b.error === "string" && b.error !== "slot_conflict");
    assert.ok(refusals.length >= 20);
    for (const b of refusals) {
      assert.doesNotMatch(JSON.stringify(b), /\d{7,}/);
      assert.doesNotMatch(String(b.message), /ctr_|_|\d{4}-\d{2}/);
    }
  });

  // ── Fail-open ───────────────────────────────────────────────────────────
  console.log("fail-open:");

  await test("the account read throws → today's behaviour on every route (22:00 Friday accepted), one alert key, never a 500", async () => {
    alerts.length = 0;
    load.bookingHoursDeps.loadAccount = async () => {
      throw new Error("db down");
    };
    try {
      for (const route of ROUTES) {
        const r = await post(route, "u-admin", bodyFor(route, PROBE.date, PROBE.time), "on");
        const off = await post(route, "u-admin", bodyFor(route, PROBE.date, PROBE.time), "off");
        assert.equal(r.status, 200, route);
        assert.equal(r.text, off.text, route);
        assert.deepEqual(r.google, off.google, route);
      }
    } finally {
      load.bookingHoursDeps.loadAccount = realLoad;
    }
    await flush();
    assert.deepEqual([...new Set(alerts)], ["booking_hours_failed:u-admin"]);
  });

  await test("a stored business that throws when read → today's behaviour + the failed alert", async () => {
    alerts.length = 0;
    const hostile = { get centres(): unknown { throw new Error("bad json"); } };
    load.bookingHoursDeps.loadAccount = async () => ({ role: "admin", primaryLanguage: "fr", business: hostile });
    try {
      const r = await post("book", "u-admin", bodyFor("book", PROBE.date, PROBE.time), "on");
      assert.equal(r.status, 200);
    } finally {
      load.bookingHoursDeps.loadAccount = realLoad;
    }
    await flush();
    assert.deepEqual(alerts, ["booking_hours_failed:u-admin"]);
  });

  await test("the alert sink itself throwing changes nothing", async () => {
    const realAlert = load.bookingHoursDeps.alert;
    load.bookingHoursDeps.alert = () => {
      throw new Error("sink down");
    };
    load.bookingHoursDeps.loadAccount = async () => {
      throw new Error("db down");
    };
    try {
      const r = await post("availability", "u-admin", bodyFor("availability", PROBE.date), "on");
      assert.equal(r.status, 200);
    } finally {
      load.bookingHoursDeps.loadAccount = realLoad;
      load.bookingHoursDeps.alert = realAlert;
    }
  });

  await test("invalid hours (close before open) → today's behaviour + one invalid-hours alert key", async () => {
    alerts.length = 0;
    for (const route of ROUTES) {
      const r = await post(route, "u-invalid", bodyFor(route, PROBE.date, PROBE.time), "on");
      const off = await post(route, "u-invalid", bodyFor(route, PROBE.date, PROBE.time), "off");
      assert.equal(r.text, off.text, route);
    }
    await flush();
    assert.deepEqual([...new Set(alerts)], ["booking_hours_invalid:u-invalid"]);
  });

  console.log(`\n${passed} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
