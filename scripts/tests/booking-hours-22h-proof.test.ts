// G1 failing-on-main proof: with BOOKING_HOURS=admin, a 22:00 booking on the
// admin account's place (Sun–Thu 09:00–17:00) is REFUSED (409 outside_hours)
// and nothing is written to Google. On main (before G1) the same request is
// CONFIRMED (200, the event inserted): this file fails there. It only uses
// seams main also has (lib/google agentCallerDeps); the G1 account seam is
// loaded when present.
// Run with:  npx tsx scripts/tests/booking-hours-22h-proof.test.ts

import assert from "node:assert/strict";

import { NextRequest } from "next/server";

const SECRET = "test-internal-secret";
process.env.INTERNAL_SECRET = SECRET;
process.env.BOOKING_HOURS = "admin";
delete process.env.DATABASE_URL;

// Frozen clock: Monday 2026-11-30 10:00 in Jerusalem.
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
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`outbound fetch blocked in test: ${String(input)}`);
}) as typeof fetch;

const PHONE = "+15555550101";
const USER = "u-admin-mock";
const day = (open: boolean) => ({ open, openTime: "09:00", closeTime: "17:00" });
const HOURS = { mon: day(true), tue: day(true), wed: day(true), thu: day(true), fri: day(false), sat: day(false), sun: day(true) };

async function main() {
  const inserts: unknown[] = [];
  const google = await import("../../lib/google");
  const deps = google.agentCallerDeps as unknown as Record<string, unknown>;
  deps.auth = async () => null;
  deps.resolveTenantByPhone = async (p: string) => (p === PHONE ? { user: { id: USER } } : null);
  deps.getTenantGoogleClients = async () => ({
    calendar: {
      events: {
        list: async () => ({ data: { items: [] } }),
        insert: async (a: unknown) => {
          inserts.push(a);
          return { data: { id: "evt-new", htmlLink: "https://calendar.example.com/evt-new" } };
        },
      },
    },
    sheets: {},
    calendarId: "cal-mock",
    sheetId: null,
  });
  // The G1 account seam (absent on main: the route then has no hours rule).
  const modPath = "../../lib/booking-hours-load";
  const load = (await import(modPath).catch(() => null)) as null | {
    bookingHoursDeps: { loadAccount: unknown; alert: unknown };
  };
  if (load) {
    load.bookingHoursDeps.loadAccount = async () => ({
      role: "admin",
      primaryLanguage: "fr",
      business: { centres: [{ id: "ctr_studio", name: "Studio Mock", address: "", hours: HOURS }] },
    });
    load.bookingHoursDeps.alert = async () => true;
  }

  const { POST } = await import("../../app/api/calendar/book/route");
  const res = await POST(
    new NextRequest("https://example.test/api/calendar/book", {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-secret": SECRET, "x-tenant-phone": PHONE },
      body: JSON.stringify({ name: "Mock Client", phone: "+15555550123", date: "2026-12-01", time: "22:00", duration: 30, location: null }),
    }),
  );
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(res.status, 409, `a 22:00 booking must be refused, got ${res.status} ${JSON.stringify(body)}`);
  assert.equal(body.error, "outside_hours");
  assert.deepEqual([body.open, body.close], ["09:00", "17:00"]);
  assert.equal(inserts.length, 0, "nothing written to Google");
  console.log("  ok - a 22:00 booking on the admin account's place is refused (409 outside_hours), nothing written");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
