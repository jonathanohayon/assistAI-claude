// Editing an appointment in the dashboard's calendar (22/12). The form used to
// fill the hours in the BROWSER's zone while the server saved them as Israel's:
// a save from Paris, without touching the hour, moved the appointment.
//   1. the form's dates (app/[locale]/dashboard/calendar/appointment-edit.ts),
//      this process running on Europe/Paris, the account elsewhere, on both
//      sides of the clock changes;
//   2. the real PUT handler with an in-memory Google: the same instants.
// No DB, no network. Mock data only.
// Run with:  npx tsx scripts/tests/calendar-edit-zone.test.ts

process.env.TZ = "Europe/Paris";

import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";

import { NextRequest } from "next/server";

import { editBody, openEdit, readsOtherHours, wallTime, zoneLabel } from "../../app/[locale]/dashboard/calendar/appointment-edit";
import { zonedToUTCISO } from "../../lib/tz";

assert.equal(new Intl.DateTimeFormat().resolvedOptions().timeZone, "Europe/Paris", "this process stands for a browser in Paris");
globalThis.fetch = (async () => {
  throw new Error("outbound fetch blocked in test");
}) as typeof fetch;

// ── In-memory Google and account ────────────────────────────────────────
let storedZone: string | null = null;
let patches: { summary?: string; description?: string; start?: { dateTime: string; timeZone: string }; end?: { dateTime: string; timeZone: string } }[] = [];
const FAKES: Record<string, unknown> = {
  "lib/api/auth-guards": { resolveTargetUserId: async () => ({ userId: "u-mock" }) },
  "lib/api/site-guard": { receptionOnlyRefusal: async () => null },
  "lib/google": {
    getTenantGoogleClients: async () => ({
      calendarId: "primary",
      timeZone: storedZone,
      calendar: {
        events: {
          patch: async ({ requestBody }: { requestBody: (typeof patches)[number] }) => {
            patches.push(requestBody);
            return { data: { id: "evt-1", start: requestBody.start, end: requestBody.end } };
          },
        },
      },
    }),
  },
};
const M = Module as unknown as { _load: (req: string, parent: unknown, main: boolean) => unknown; _resolveFilename: (req: string, parent: unknown) => string };
const load = M._load;
M._load = function (req, parent, main) {
  let file = "";
  try {
    file = path.relative(process.cwd(), M._resolveFilename(req, parent)).replace(/\.ts$/, "");
  } catch {
    // Not resolvable here: left to the real loader.
  }
  return Object.hasOwn(FAKES, file) ? FAKES[file] : load.call(this, req, parent, main);
};

const appointment = (start: string, end: string) => ({ summary: "RDV", description: "Tel : +15555550999", start, end });
type Appt = ReturnType<typeof appointment>;

async function main() {
  const { PUT } = await import("../../app/api/dashboard/calendar/route");
  /** Saves `change` on the form opened for `e`; returns the body sent, what Google got, and the instants it means. */
  const save = async (e: Appt, zone: string | null, change: Partial<ReturnType<typeof openEdit>>) => {
    storedZone = zone;
    patches = [];
    const tz = zone ?? "Asia/Jerusalem";
    const body = editBody({ ...openEdit(e, tz), ...change }, e, tz);
    const res = await PUT(new NextRequest("http://localhost/api/dashboard/calendar", { method: "PUT", body: JSON.stringify({ eventId: "evt-1", ...body }) }));
    assert.equal(res.status, 200);
    const [p] = patches;
    const at = (x: { dateTime: string; timeZone: string } | undefined) => (x ? zonedToUTCISO(x.dateTime.slice(0, 10), x.dateTime.slice(11, 16), x.timeZone) : null);
    return { body, patch: p, start: at(p.start), end: at(p.end) };
  };

  // 10:00–11:00 in the account's zone, winter and summer, and the days around the clock changes of
  // Israel (26/03/2027, 25/10/2026) and Paris (28/03/2027, 25/10/2026), New York too (14/03/2027, 01/11/2026).
  const DAYS = ["2026-12-22", "2027-07-01", "2026-10-24", "2026-10-25", "2026-10-26", "2026-11-01", "2027-03-14", "2027-03-25", "2027-03-26", "2027-03-27", "2027-03-28", "2027-03-29"];
  for (const zone of [null, "Asia/Jerusalem", "Europe/Paris", "America/New_York", "Asia/Tokyo"]) {
    const tz = zone ?? "Asia/Jerusalem";
    for (const d of DAYS) {
      const at = (h: string) => zonedToUTCISO(d, h, tz);
      const e = appointment(at("10:00"), at("11:00"));
      const where = `${tz} ${d}`;
      assert.deepEqual(openEdit(e, tz), { summary: "RDV", description: e.description, startDate: d, startTime: "10:00", endDate: d, endTime: "11:00" }, `${where}: the form shows the account's hours`);

      const kept = await save(e, zone, { summary: "RDV confirmé" });
      assert.deepEqual(Object.keys(kept.body).sort(), ["description", "summary"], `${where}: no date is sent when none was changed`);
      assert.deepEqual(kept.patch, { summary: "RDV confirmé", description: e.description }, `${where}: the calendar keeps its moment`);

      const moved = await save(e, zone, { startTime: "11:00", endTime: "12:00" });
      assert.deepEqual([moved.start, moved.end], [at("11:00"), at("12:00")], `${where}: 11:00 is 11:00 in the account's zone`);
      assert.equal(moved.patch.start?.timeZone, tz);

      const longer = await save(e, zone, { endTime: "11:30" });
      assert.deepEqual([longer.start, longer.end], [e.start, at("11:30")], `${where}: a longer appointment starts at the same instant`);
    }
  }

  // The hour played twice when Israel's clock goes back (25/10/2026): untouched, it stays the second one.
  const twice = appointment("2026-10-24T23:30:00.000Z", "2026-10-25T00:00:00.000Z");
  assert.equal(wallTime(twice.start, "Asia/Jerusalem").time, "01:30");
  assert.equal((await save(twice, null, { description: "note" })).start, null, "repeated hour: nothing about the date is sent");

  // An all-day appointment: a new title sends no hour.
  assert.deepEqual((await save(appointment("2026-12-22", "2026-12-23"), null, { summary: "Fermé" })).patch, { summary: "Fermé", description: "Tel : +15555550999" });

  // The line naming the zone: only when this browser (Paris) would read other hours.
  const noon = appointment("2026-12-22T10:00:00Z", "2026-12-22T11:00:00Z");
  assert.equal(readsOtherHours(noon, "Asia/Jerusalem"), true);
  assert.equal(readsOtherHours(noon, "Europe/Paris"), false);
  assert.equal(readsOtherHours(noon, "Europe/Brussels"), false, "another name, the same hours: no line");

  // Its words come from the runtime's own names: only their presence is pinned, and the fallback.
  assert.match(zoneLabel("Asia/Jerusalem", "fr-FR"), /Israël/);
  assert.equal(zoneLabel("Not/AZone", "fr-FR"), "Not/AZone");

  console.log("calendar-edit-zone: ok");
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
