// When the reminders job sends (lib/appointment-reminders-schedule.ts), called
// once a day at 15:00 UTC or every hour. PURE: no Google, Twilio or database.
// Run with:  npx tsx scripts/tests/reminders-schedule.test.ts

import assert from "node:assert/strict";

import { reminderDay } from "../../lib/appointment-reminders-run";
import { nextRemindersState, parseRemindersState, remindersDue, type RemindersState } from "../../lib/appointment-reminders-schedule";

const HOUR = 3600_000;
const ZONES = ["Pacific/Honolulu", "America/Los_Angeles", "America/New_York", "UTC", "Europe/Paris", "Asia/Jerusalem", "Asia/Kolkata", "Asia/Dhaka", "Asia/Shanghai", "Asia/Tokyo", "Pacific/Auckland"];
const localHour = (at: number, zone: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" }).format(at));
const every = (from: string, hours: number, days: number) => Array.from({ length: Math.floor((days * 24) / hours) }, (_, i) => Date.parse(from) + i * hours * HOUR);

/** The job at each of these times: what each zone's account was sent (local hour, day reminded). */
function simulate(runs: number[], opts: { unreadable?: (at: number, zone: string) => boolean; state?: RemindersState } = {}) {
  let state = opts.state ?? { lastRun: null, done: {}, told: {} };
  const sent = Object.fromEntries(ZONES.map((z) => [z, [] as { at: number; hour: number; day: string }[]]));
  for (const at of runs) {
    const now = new Date(at);
    const done: Record<string, string> = {};
    for (const zone of ZONES) {
      if (!remindersDue({ now, timeZone: zone, lastRun: state.lastRun, done: state.done[zone] })) continue;
      if (opts.unreadable?.(at, zone)) continue;
      const day = reminderDay(now, zone).tomorrow;
      sent[zone].push({ at, hour: localHour(at, zone), day });
      done[zone] = day;
    }
    state = nextRemindersState(state, now, { done, told: {} });
  }
  return sent;
}
type Sent = ReturnType<typeof simulate>;
const noNight = (sent: Sent) => {
  for (const [z, l] of Object.entries(sent)) for (const s of l) assert.ok(s.hour >= 8 && s.hour <= 20, `${z}: sent at ${s.hour}:00`);
};
const onceADay = (l: { day: string }[]) => new Set(l.map((s) => s.day)).size === l.length;
/** The hourly schedule already running since the hour before `from`. */
const running = (from: string): RemindersState => ({ lastRun: Date.parse(from) - HOUR, done: {}, told: {} });

// Winter, summer, and the weeks the clocks change.
for (const start of ["2026-12-20", "2026-07-10", "2026-03-26", "2026-10-23"]) {
  // ── Every hour: each zone, every day, at 17:00 its time ────────────────
  const from = `${start}T00:20:00Z`;
  const hourly = simulate(every(from, 1, 7), { state: running(from) });
  noNight(hourly);
  for (const z of ZONES) {
    assert.ok(hourly[z].length >= 6 && onceADay(hourly[z]), `${start} ${z}: once a day`);
    // The first may be later: the week starts in the middle of an evening.
    assert.ok(hourly[z].slice(1).every((s) => s.hour === 17), `${start} ${z}: at 17:00`);
  }

  // ── Once a day at 15:00 UTC ────────────────────────────────────────────
  const daily = simulate(every(`${start}T15:00:00Z`, 24, 7));
  noNight(daily);
  for (const z of ZONES) assert.ok(onceADay(daily[z]), `${start} ${z}`);
  for (const z of ["America/New_York", "UTC", "Europe/Paris", "Asia/Jerusalem", "Asia/Kolkata"]) assert.equal(daily[z].length, 7, `${start} ${z}: every day`);
}

// ── Who gets none while the schedule is daily (it is night there) ──────────
{
  const none = (day: string) => {
    const sent = simulate([Date.parse(`${day}T15:00:00Z`)]);
    return ZONES.filter((z) => !sent[z].length);
  };
  const east = ["Asia/Dhaka", "Asia/Shanghai", "Asia/Tokyo", "Pacific/Auckland"];
  assert.deepEqual(none("2026-12-20"), ["Pacific/Honolulu", "America/Los_Angeles", ...east], "winter: 07:00 in Los Angeles");
  assert.deepEqual(none("2026-07-10"), ["Pacific/Honolulu", ...east], "summer");
}

// ── Israel in summer, every hour: 17:00 is 14:00 UTC, before the daily job's hour ──
{
  const sent = simulate(every("2026-07-10T00:00:00Z", 1, 1), { state: running("2026-07-10T00:00:00Z") });
  assert.deepEqual(sent["Asia/Jerusalem"].map((s) => new Date(s.at).toISOString()), ["2026-07-10T14:00:00.000Z"]);
}

// ── Missed hourly runs ─────────────────────────────────────────────────────
{
  const all = every("2026-12-20T00:00:00Z", 1, 4);
  const evening = Date.parse("2026-12-21T15:00:00Z"); // 17:00 in Israel
  const without = (missed: (at: number) => boolean) => simulate(all.filter((at) => !missed(at)), { state: running("2026-12-20T00:00:00Z") });
  // One missed at 17:00: sent at 18:00, once.
  assert.deepEqual(without((at) => at === evening)["Asia/Jerusalem"].map((s) => [s.day, s.hour]), [["2026-12-21", 17], ["2026-12-22", 18], ["2026-12-23", 17], ["2026-12-24", 17]]);
  // Nine hours missed: whoever is caught up is in their day, and only once.
  const outage = without((at) => at >= evening && at < evening + 9 * HOUR);
  noNight(outage);
  for (const z of ZONES) assert.ok(onceADay(outage[z]), z);
  // One missed run is not 6 hours: no morning reminder because of it.
  assert.ok(!remindersDue({ now: new Date("2026-12-21T08:00:00Z"), timeZone: "Asia/Jerusalem", lastRun: Date.parse("2026-12-21T06:00:00Z"), done: undefined }));
}

// ── A calendar that can't be read at 17:00 is tried again the same evening ──
{
  const sent = simulate(every("2026-12-20T00:00:00Z", 1, 1), { state: running("2026-12-20T00:00:00Z"), unreadable: (at, z) => z === "Asia/Jerusalem" && localHour(at, z) === 17 });
  assert.deepEqual(sent["Asia/Jerusalem"].map((s) => s.hour), [18]);
}

// ── The day the schedule goes from daily to hourly: nobody twice ───────────
{
  const sent = simulate([...every("2026-12-20T15:00:00Z", 24, 2), ...every("2026-12-21T16:00:00Z", 1, 3)]);
  noNight(sent);
  for (const z of ZONES) assert.ok(onceADay(sent[z]), z);
  for (const day of ["2026-12-21", "2026-12-22", "2026-12-23"]) assert.ok(sent["Asia/Jerusalem"].some((s) => s.day === day), day);
}

// ── The stored state ───────────────────────────────────────────────────────
for (const bad of [undefined, "", "not json", "[]", "null", '{"done":[]}', '{"lastRun":"x","done":3}']) assert.deepEqual(parseRemindersState(bad), { lastRun: null, done: {}, told: {} }, String(bad));
{
  const now = new Date("2026-12-22T15:00:00Z");
  const next = nextRemindersState({ lastRun: 1, done: { old: "2026-12-20", a: "2026-12-22", b: "2026-12-23" }, told: { old: "2026-12-20", a: "2026-12-22" } }, now, { done: { a: "2026-12-23" }, told: { b: "2026-12-23" } });
  assert.deepEqual(next, { lastRun: now.getTime(), done: { a: "2026-12-23", b: "2026-12-23" }, told: { a: "2026-12-22", b: "2026-12-23" } });
  assert.deepEqual(parseRemindersState(JSON.stringify(next)), next);
}
console.log("reminders-schedule: ok");
