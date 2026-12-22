// G2: the calendar routes (availability, list-dates, book, reschedule, find)
// with the account's time zone (users.time_zone, read with the Google clients).
//   1. byte-identity: an account whose zone is ABSENT from the read, NULL,
//      INVALID ("Mars/Olympus") or "Asia/Jerusalem" gets the same status, the
//      same body bytes and the same Google calls, on every route, with
//      BOOKING_HOURS off and on (a place); the invalid one alerts the admins;
//   2. Europe/Paris: the slots, the past check, the overlap check, the Google
//      read window and the event written are Paris wall clock;
//   3. Asia/Tokyo: a slot already past in Tokyo is refused (future in Jerusalem);
//   4. Pacific/Honolulu: list-dates' "tomorrow" is Honolulu's;
//   5. BOOKING_HOURS on, a place in Paris: its hours are Paris wall clock;
//   6. F4 (VP: a VOX account's zone is display-only for now): a vox account
//      with America/New_York or Asia/Tokyo stored gets the NULL account's
//      bytes and Google calls on every route and mode; a reception account
//      with Europe/Paris (the site read) gets exactly u-paris's (G2 unchanged).
//
// The handlers run for real, outside Next, as the worker (internal secret +
// tenant phone). Google is an in-memory fake that records every call; the
// account read and the admin alert are injected (no DB); outbound HTTP is
// blocked. Mock data only (+1555 numbers).
// Run with:  npx tsx scripts/tests/account-timezone-routes.test.ts

import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";

import { NextRequest } from "next/server";

const SECRET = "test-internal-secret";
process.env.INTERNAL_SECRET = SECRET;
delete process.env.DATABASE_URL;
delete process.env.BOOKING_HOURS;

// Frozen clock: Monday 2026-11-30 08:00 UTC = 10:00 Jerusalem, 09:00 Paris,
// 17:00 Tokyo, and Sunday 29 November 22:00 in Honolulu.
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

const day = (open: boolean) => ({ open, openTime: "09:00", closeTime: "17:00" });
const MON_FRI = { mon: day(true), tue: day(true), wed: day(true), thu: day(true), fri: day(true), sat: day(false), sun: day(false) };
const BUSINESS = { identity: { name: "Mock", tagline: "", email: "owner@example.com" }, centres: [{ id: "ctr_mock", name: "Studio Mock", hours: MON_FRI }], services: [] };

// `tz`: "absent" = the read carries no timeZone key; else the stored value.
const ACCOUNTS: Record<string, { phone: string; tz: "absent" | string | null; site?: string }> = {
  "u-absent": { phone: "+15555550201", tz: "absent" },
  "u-null": { phone: "+15555550202", tz: null },
  "u-invalid": { phone: "+15555550203", tz: "Mars/Olympus" },
  "u-jerusalem": { phone: "+15555550204", tz: "Asia/Jerusalem" },
  "u-paris": { phone: "+15555550205", tz: "Europe/Paris" },
  "u-tokyo": { phone: "+15555550206", tz: "Asia/Tokyo" },
  "u-honolulu": { phone: "+15555550207", tz: "Pacific/Honolulu" },
  // F4: the site read with the zone (lib/google.ts getTenantGoogleClients).
  "u-vox-ny": { phone: "+15555550208", tz: "America/New_York", site: "vox" },
  "u-vox-tokyo": { phone: "+15555550209", tz: "Asia/Tokyo", site: "vox" },
  "u-vox-null": { phone: "+15555550210", tz: null, site: "vox" },
  "u-rec-paris": { phone: "+15555550211", tz: "Europe/Paris", site: "reception" },
};
const byPhone = Object.fromEntries(Object.entries(ACCOUNTS).map(([id, a]) => [a.phone, id]));

let calls: Call[] = [];
// One busy event every day 09:00–09:30 UTC (10:00 Paris in winter, 11:00 Jerusalem).
function fakeGoogle(userId: string) {
  const rec = (api: string, data: (args: unknown) => unknown) => async (args: unknown) => {
    calls.push({ api, args });
    return { data: data(args) };
  };
  const list = (args: unknown) => {
    const { timeMin, timeMax } = args as { timeMin: string; timeMax: string };
    const items: unknown[] = [];
    for (let i = 0; i < 45; i++) {
      const d = new RealDate(RealDate.UTC(2026, 10, 25 + i)).toISOString().slice(0, 10);
      const ev = {
        id: `b-${d}`,
        summary: "Busy",
        description: "Tel : +15555550999",
        start: { dateTime: `${d}T09:00:00Z` },
        end: { dateTime: `${d}T09:30:00Z` },
      };
      const s = new RealDate(ev.start.dateTime).getTime();
      const e = new RealDate(ev.end.dateTime).getTime();
      if (s < new RealDate(timeMax).getTime() && e > new RealDate(timeMin).getTime()) items.push(ev);
    }
    return { items };
  };
  const existing = {
    id: "evt-1",
    summary: "RDV — Mock Client",
    start: { dateTime: "2026-12-02T12:00:00Z" },
    end: { dateTime: "2026-12-02T12:30:00Z" },
  };
  const a = ACCOUNTS[userId];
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
    ...(a.tz === "absent" ? {} : { timeZone: a.tz }),
    ...(a.site ? { site: a.site } : {}),
  };
}

const ROUTE = {
  availability: "../../app/api/calendar/availability/route",
  "list-dates": "../../app/api/calendar/list-dates/route",
  book: "../../app/api/calendar/book/route",
  reschedule: "../../app/api/calendar/reschedule/route",
  find: "../../app/api/calendar/find/route",
} as const;
type RouteName = keyof typeof ROUTE;
type Mode = "off" | "on";
type Outcome = { status: number; text: string; json: Body; google: Call[] };

async function post(route: RouteName, user: string, body: Body, mode: Mode = "off"): Promise<Outcome> {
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
const listArgs = (o: Outcome) => o.google.filter((c) => c.api === "list").map((c) => c.args as Record<string, unknown>);
const written = (o: Outcome, api: "insert" | "patch") =>
  (o.google.find((c) => c.api === api)?.args as { requestBody: { start: unknown; end: unknown } } | undefined)?.requestBody;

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
  const alerts: string[] = [];
  load.bookingHoursDeps.loadAccount = async () => ({ role: "admin", primaryLanguage: "fr", business: BUSINESS });
  load.bookingHoursDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  // ── 1. Byte-identity ────────────────────────────────────────────────────
  console.log("1. NULL / absent / invalid / Asia/Jerusalem: byte-identical answers and Google calls");
  const CASES: Array<[RouteName, Body]> = [
    ["availability", { date: "2026-12-01", duration: 30, location: null }],
    ["availability", { date: "2026-11-30", duration: 60, location: null }],
    ["list-dates", { count: 3, duration: 30, location: null }],
    ["list-dates", { after: "2026-12-04", count: 5, duration: 30, location: null }],
    ["book", { ...BOOK, date: "2026-12-01", time: "10:00" }],
    ["book", { ...BOOK, date: "2026-12-01", time: "11:00" }],
    ["book", { ...BOOK, date: "2026-11-30", time: "09:30" }],
    ["book", { ...BOOK, date: "2026-12-05", time: "10:00" }],
    ["book", { ...BOOK, date: "2026-12-01", time: "17:00" }],
    ["reschedule", { eventId: "evt-1", newDate: "2026-12-01", newTime: "10:00", location: null }],
    ["reschedule", { eventId: "evt-1", newDate: "2026-11-30", newTime: "09:30", location: null }],
    ["find", { phone: "+15555550999", date: "2026-12-01" }],
    ["find", { phone: "+15555550999" }],
  ];
  for (const mode of ["off", "on"] as Mode[]) {
    for (const [route, body] of CASES) {
      await test(`${mode} ${route} ${JSON.stringify(body)}`, async () => {
        alerts.length = 0;
        const base = await post(route, "u-absent", body, mode);
        for (const u of ["u-null", "u-invalid", "u-jerusalem"]) {
          const o = await post(route, u, body, mode);
          assert.equal(o.status, base.status, u);
          assert.equal(o.text, base.text, u);
          assert.deepEqual(o.google, base.google, u);
        }
        await flush();
        // Only the invalid zone alerts (its own key); NULL / absent / Asia/Jerusalem never do.
        assert.ok(alerts.length >= 1, "the invalid zone alerts");
        assert.ok(alerts.every((k) => k === "time_zone_invalid:u-invalid"), alerts.join(","));
      });
    }
  }
  await test("the NULL account's Google calls use Asia/Jerusalem (today's)", async () => {
    const o = await post("availability", "u-null", { date: "2026-12-01", duration: 30, location: null });
    assert.deepEqual(
      listArgs(o).map((a) => [a.timeMin, a.timeMax, a.timeZone]),
      [["2026-12-01T06:00:00.000Z", "2026-12-01T18:00:00.000Z", "Asia/Jerusalem"]],
    );
    assert.ok(!(o.json.available_slots as string[]).includes("11:00"), "11:00 Jerusalem = the busy 09:00Z");
  });

  // ── 2. Europe/Paris ────────────────────────────────────────────────────
  console.log("2. Europe/Paris");
  await test("availability: 09:00-18:00 Paris, read 08:00-20:00 Paris, 10:00 Paris busy", async () => {
    const o = await post("availability", "u-paris", { date: "2026-12-01", duration: 30, location: null });
    assert.equal(o.status, 200);
    assert.deepEqual(
      listArgs(o).map((a) => [a.timeMin, a.timeMax, a.timeZone]),
      [["2026-12-01T07:00:00.000Z", "2026-12-01T19:00:00.000Z", "Europe/Paris"]],
    );
    const slots = o.json.available_slots as string[];
    assert.equal(slots[0], "09:00");
    assert.ok(!slots.includes("10:00"));
    assert.ok(slots.includes("11:00"));
    assert.equal(slots[slots.length - 1], "17:30");
  });
  await test("book 09:30 today: past in Jerusalem (400), future in Paris (200, written in Paris time)", async () => {
    const body = { ...BOOK, date: "2026-11-30", time: "09:30" };
    const j = await post("book", "u-null", body);
    assert.equal(j.status, 400);
    assert.match(String(j.json.error), /déjà passé/);
    const p = await post("book", "u-paris", body);
    assert.equal(p.status, 200, p.text);
    assert.deepEqual(written(p, "insert"), {
      ...written(p, "insert"),
      start: { dateTime: "2026-11-30T09:30:00", timeZone: "Europe/Paris" },
      end: { dateTime: "2026-11-30T10:00:00", timeZone: "Europe/Paris" },
    });
    const conflictRead = listArgs(p)[0];
    assert.equal(conflictRead.timeMin, "2026-11-30T08:30:00.000Z");
    assert.equal(conflictRead.timeZone, "Europe/Paris");
  });
  await test("book 10:00 on 1 December: busy in Paris (409 + Paris slots), free in Jerusalem", async () => {
    const body = { ...BOOK, date: "2026-12-01", time: "10:00" };
    const p = await post("book", "u-paris", body);
    assert.equal(p.status, 409);
    assert.equal(p.json.error, "slot_conflict");
    assert.ok(!(p.json.available_slots as string[]).includes("10:00"));
    assert.equal(written(p, "insert"), undefined, "nothing written");
    const j = await post("book", "u-null", body);
    assert.equal(j.status, 200);
  });
  await test("reschedule to 09:30 today: Paris accepts and patches in Paris time; Jerusalem refuses", async () => {
    const body = { eventId: "evt-1", newDate: "2026-11-30", newTime: "09:30", location: null };
    assert.equal((await post("reschedule", "u-null", body)).status, 400);
    const p = await post("reschedule", "u-paris", body);
    assert.equal(p.status, 200, p.text);
    const rb = written(p, "patch")!;
    assert.deepEqual(rb.start, { dateTime: "2026-11-30T09:30:00", timeZone: "Europe/Paris" });
    assert.deepEqual(rb.end, { dateTime: "2026-11-30T10:00:00", timeZone: "Europe/Paris" });
  });
  await test("find: the day's bounds and Google's offsets are Paris's", async () => {
    const p = await post("find", "u-paris", { phone: "+15555550999", date: "2026-12-01" });
    assert.equal(p.status, 200);
    assert.deepEqual(
      listArgs(p).map((a) => [a.timeMin, a.timeMax, a.timeZone]),
      [["2026-11-30T23:00:00.000Z", "2026-12-01T22:59:59.000Z", "Europe/Paris"]],
    );
    assert.equal((p.json.events as unknown[]).length, 1);
  });

  // ── 3. Asia/Tokyo ──────────────────────────────────────────────────────
  console.log("3. Asia/Tokyo");
  await test("book 16:30 today: past in Tokyo (400), future in Jerusalem (200)", async () => {
    const body = { ...BOOK, date: "2026-11-30", time: "16:30" };
    const t = await post("book", "u-tokyo", body);
    assert.equal(t.status, 400);
    assert.match(String(t.json.error), /déjà passé/);
    assert.deepEqual(t.google, [], "refused before any Google call");
    assert.equal((await post("book", "u-null", body)).status, 200);
  });

  // ── 4. Pacific/Honolulu ────────────────────────────────────────────────
  console.log("4. Pacific/Honolulu");
  await test("list-dates without `after`: tomorrow is Honolulu's (30 Nov), Jerusalem's is 1 Dec", async () => {
    const h = await post("list-dates", "u-honolulu", { count: 2, duration: 30, location: null });
    assert.equal(h.status, 200);
    assert.deepEqual((h.json.dates as Array<{ date: string }>).map((d) => d.date), ["2026-11-30", "2026-12-01"]);
    assert.equal(listArgs(h)[0].timeZone, "Pacific/Honolulu");
    const j = await post("list-dates", "u-null", { count: 2, duration: 30, location: null });
    assert.deepEqual((j.json.dates as Array<{ date: string }>).map((d) => d.date), ["2026-12-01", "2026-12-02"]);
  });

  // ── 5. BOOKING_HOURS on, a place in Paris ──────────────────────────────
  console.log("5. BOOKING_HOURS on, one place Mon–Fri 09:00–17:00, account in Paris");
  await test("availability: the place's window in Paris, the whole Paris day read", async () => {
    const p = await post("availability", "u-paris", { date: "2026-12-01", duration: 30, location: null }, "on");
    assert.equal(p.status, 200);
    assert.deepEqual(
      listArgs(p).map((a) => [a.timeMin, a.timeMax, a.timeZone]),
      [["2026-11-30T23:00:00.000Z", "2026-12-01T23:00:00.000Z", "Europe/Paris"]],
    );
    const slots = p.json.available_slots as string[];
    assert.equal(slots[0], "09:00");
    assert.ok(!slots.includes("10:00"));
    assert.equal(slots[slots.length - 1], "16:30");
  });
  await test("book 17:00 Paris → 409 outside_hours (no Google call); 09:30 today → 200 in Paris time", async () => {
    const out = await post("book", "u-paris", { ...BOOK, date: "2026-12-01", time: "17:00" }, "on");
    assert.equal(out.status, 409);
    assert.equal(out.json.error, "outside_hours");
    assert.deepEqual([out.json.open, out.json.close], ["09:00", "17:00"]);
    assert.deepEqual(out.google, []);
    const ok = await post("book", "u-paris", { ...BOOK, date: "2026-11-30", time: "09:30" }, "on");
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual(written(ok, "insert")!.start, { dateTime: "2026-11-30T09:30:00", timeZone: "Europe/Paris" });
  });
  await test("book on Saturday → 409 closed_day", async () => {
    const r = await post("book", "u-paris", { ...BOOK, date: "2026-12-05", time: "10:00" }, "on");
    assert.equal(r.status, 409);
    assert.equal(r.json.error, "closed_day");
    assert.deepEqual(r.json.next_dates, ["2026-12-07", "2026-12-08", "2026-12-09"]);
  });

  // ── 6. F4: a vox account's zone is display-only on the call path ───────
  console.log("6. vox: the stored zone has no calendar effect; reception unchanged");
  for (const mode of ["off", "on"] as Mode[]) {
    for (const [route, body] of CASES) {
      await test(`${mode} ${route} ${JSON.stringify(body)}: vox NY / Tokyo = NULL; reception Paris = u-paris`, async () => {
        const base = await post(route, "u-null", body, mode);
        for (const u of ["u-vox-ny", "u-vox-tokyo", "u-vox-null"]) {
          const o = await post(route, u, body, mode);
          assert.equal(o.status, base.status, u);
          assert.equal(o.text, base.text, u);
          assert.deepEqual(o.google, base.google, u);
        }
        const paris = await post(route, "u-paris", body, mode);
        const rec = await post(route, "u-rec-paris", body, mode);
        assert.deepEqual([rec.status, rec.text, rec.google], [paris.status, paris.text, paris.google], "reception Paris");
      });
    }
  }
  await test("vox America/New_York: the slots and the Google read window are the NULL case's (Asia/Jerusalem)", async () => {
    const o = await post("availability", "u-vox-ny", { date: "2026-12-01", duration: 30, location: null });
    const n = await post("availability", "u-null", { date: "2026-12-01", duration: 30, location: null });
    assert.deepEqual(o.json.available_slots, n.json.available_slots);
    assert.deepEqual(listArgs(o).map((a) => a.timeZone), ["Asia/Jerusalem"]);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
