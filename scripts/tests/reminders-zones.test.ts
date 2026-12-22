// The J-1 customer reminder is in the ACCOUNT's zone: which appointments are
// "tomorrow", and the hour the customer reads. No Google, Twilio or database.
// Run with:  npx tsx scripts/tests/reminders-zones.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { type ReminderCalendarEvent, type ReminderDeps, reminderDay, remindTenant } from "../../lib/appointment-reminders-run";
import { jerusalemToUTCISO, zonedToUTCISO } from "../../lib/tz";

for (const k of Object.keys(process.env)) if (k.startsWith("TWILIO") || k.startsWith("WHATSAPP")) delete process.env[k];

const IL = "Asia/Jerusalem";
const DAY = 86_400_000;
/** The job's hour: once a day at 15:00 UTC. */
const runAt = (day: string) => new Date(`${day}T15:00:00Z`);
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

type Row = { eventId: string; clientPhone: string; status: string };
type Booked = { id: string; at: string; phone: number };

/** One run of the job over a calendar, as the route does it; `rows` = appointment_reminders. */
async function job(now: Date, zone: string, calendar: Booked[], rows: Row[]) {
  const sends: string[] = [];
  const day = reminderDay(now, zone);
  const events: ReminderCalendarEvent[] = calendar
    .filter((b) => b.at >= day.timeMin && b.at <= day.timeMax)
    .map((b) => ({ id: b.id, summary: "RDV A — Dana", description: `Centre : A\nTel : +1555${1_000_000 + b.phone}`, start: { dateTime: b.at } }));
  const deps: ReminderDeps = {
    listEvents: async () => events,
    alreadyReminded: async (ids) => rows.filter((r) => ids.includes(r.eventId)),
    callNumber: async () => null,
    localNumbers: async () => "israeli",
    holdsPlace: async () => true,
    consume: async () => ({ ok: true }) as Awaited<ReturnType<ReminderDeps["consume"]>>,
    send: async (o) => (sends.push(o.body), { ok: true, sid: "SM" }),
    record: async (r) => void rows.push({ eventId: r.eventId, clientPhone: r.clientPhone, status: r.status }),
    log: async () => {},
  };
  await remindTenant({ id: "t", primaryLanguage: "en" }, day.tomorrow, deps, zone);
  return sends;
}

async function main() {
  // Israel: the exact bounds of the former code, every day of a year (both clock changes).
  for (let i = 0; i < 366; i++) {
    const day = plus("2026-01-01", i);
    const next = plus(day, 1);
    assert.deepEqual(reminderDay(runAt(day), IL), {
      tomorrow: next,
      timeMin: jerusalemToUTCISO(next, "00:00:00"),
      timeMax: jerusalemToUTCISO(next, "23:59:59"),
    });
  }

  // The hour the customer reads is the account's, summer, winter and on the days the clocks change.
  for (const [zone, day] of [
    ["Europe/Paris", "2026-12-23"],
    ["Europe/Paris", "2026-07-01"],
    ["Europe/Paris", "2026-03-29"],
    ["Europe/Paris", "2026-10-25"],
    ["America/New_York", "2026-03-08"],
    ["America/New_York", "2026-11-01"],
    ["Asia/Kolkata", "2026-12-23"],
    [IL, "2026-12-23"],
  ]) {
    const at = zonedToUTCISO(day, "10:00:00", zone);
    const sends = await job(runAt(plus(day, -1)), zone, [{ id: "a", at, phone: 1 }], []);
    assert.equal(sends.length, 1, `${zone} ${day}`);
    assert.match(sends[0], / at 10:00 /, `${zone} ${day}`);
  }

  // The day is the account's: 20:00 in New York is already the day after in Israel.
  {
    const at = zonedToUTCISO("2026-12-23", "20:00:00", "America/New_York");
    const calendar = [{ id: "ny", at, phone: 1 }];
    assert.equal((await job(runAt("2026-12-22"), "America/New_York", calendar, [])).length, 1);
    assert.equal((await job(runAt("2026-12-22"), IL, calendar, [])).length, 0, "probe: Israel's day misses it");
  }

  // 15:00 UTC is already the next day in Tokyo (00:00) and Auckland: "tomorrow" follows.
  for (const zone of ["Asia/Tokyo", "Pacific/Auckland"]) {
    assert.equal(reminderDay(runAt("2026-12-22"), zone).tomorrow, "2026-12-24", zone);
    const at = zonedToUTCISO("2026-12-24", "10:00:00", zone);
    const [text] = await job(runAt("2026-12-22"), zone, [{ id: "a", at, phone: 1 }], []);
    assert.match(text, /tomorrow Thursday, December 24 at 10:00 /, zone);
  }

  // The zone changes between two runs. An appointment at 12:00 every day, in the zone in force when it is reminded.
  const WEST = ["Pacific/Honolulu", "America/New_York", "Europe/Paris", IL, "Asia/Kolkata", "Asia/Shanghai"];
  const EAST = ["Asia/Tokyo", "Pacific/Auckland"];
  /** Runs over a week, `from` then `to` from the fourth run: the days reminded, in order. */
  const daysOver = (from: string, to: string) =>
    Array.from({ length: 7 }, (_, i) => reminderDay(runAt(plus("2026-12-20", i)), i < 3 ? from : to).tomorrow);
  const gaps = (days: string[]) => days.slice(1).filter((d, i) => Date.parse(d) - Date.parse(days[i]) > DAY).length;
  for (const from of [...WEST, ...EAST]) {
    for (const to of [...WEST, ...EAST]) {
      const skips = WEST.includes(from) && EAST.includes(to);
      assert.equal(gaps(daysOver(from, to)), skips ? 1 : 0, `${from} → ${to}`);
    }
  }

  // Never twice: every appointment of the week, hour by hour, through every change of zone, each run done twice.
  const calendar: Booked[] = Array.from({ length: 24 * 9 }, (_, i) => ({
    id: `e${i}`,
    at: new Date(Date.parse("2026-12-20T00:00:00Z") + i * 3_600_000).toISOString(),
    phone: i,
  }));
  for (const from of [...WEST, ...EAST]) {
    for (const to of [...WEST, ...EAST]) {
      const rows: Row[] = [];
      for (let i = 0; i < 7; i++) {
        const zone = i < 3 ? from : to;
        await job(runAt(plus("2026-12-20", i)), zone, calendar, rows);
        assert.equal((await job(runAt(plus("2026-12-20", i)), zone, calendar, rows)).length, 0, "the job again sends nothing");
      }
      assert.ok(rows.length > 100, "probe: reminders were sent");
      assert.equal(new Set(rows.map((r) => r.eventId)).size, rows.length, `${from} → ${to}: none twice`);
    }
  }
  // The job hands the account's zone to both: remindTenant alone would fall back to Israel's hours.
  const route = readFileSync(new URL("../../app/api/cron/appointment-reminders/route.ts", import.meta.url), "utf8");
  assert.match(route, /reminderDay\(now, timeZone\)/);
  assert.match(route, /remindTenant\(t, tomorrow, \{[\s\S]*?\n      \}, timeZone\);/);
  console.log("reminders-zones: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
