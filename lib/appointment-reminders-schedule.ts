// When the reminders job sends an account's reminders. PURE. The job may be
// called once a day (15:00 UTC) or every hour: the same rule is right for both,
// so the code can go live before the schedule changes.
//
//   - from 17:00 to 20:59 where the account is: send, once per day reminded;
//   - at any other hour of its day (08:00 to 20:59), only when the job had not
//     run for more than 6 hours: the daily schedule, or hourly runs missed;
//   - never at night.
//
// An account with a client number that has no country code stays open until
// 20:59: its owner is told once, and a number corrected by then is reminded.

import { reminderDay } from "@/lib/appointment-reminders-run";

const EVENING_FROM = 17;
const DAY_FROM = 8;
/** 20:59 is the last minute. */
const DAY_TO = 21;
export const MISSED_RUNS_MS = 6 * 3600_000;

type Days = Record<string, string>;
/**
 * What the job remembers: its last finished run, and per account the last day
 * ("YYYY-MM-DD") it is done with (`done`) and whose missing country codes its
 * owner was told about (`told`; "<account>:failed" = a run that failed for it).
 */
export type RemindersState = { lastRun: number | null; done: Days; told: Days };

export function remindersDue(i: { now: Date; timeZone: string; lastRun: number | null; done: string | undefined }): boolean {
  if (i.done === reminderDay(i.now, i.timeZone).tomorrow) return false;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: i.timeZone, hour: "2-digit", hourCycle: "h23" }).format(i.now));
  if (hour < DAY_FROM || hour >= DAY_TO) return false;
  return hour >= EVENING_FROM || i.lastRun === null || i.now.getTime() - i.lastRun > MISSED_RUNS_MS;
}

/** The stored state; anything unreadable = nothing known (the daily schedule's reading). */
export function parseRemindersState(raw: string | undefined): RemindersState {
  try {
    const s = JSON.parse(raw ?? "null") as Partial<RemindersState> | null;
    const days = (v: unknown): Days => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, d]) => typeof d === "string")) : {});
    return { lastRun: typeof s?.lastRun === "number" ? s.lastRun : null, done: days(s?.done), told: days(s?.told) };
  } catch {
    return { lastRun: null, done: {}, told: {} };
  }
}

/** The state after a finished run: days already past everywhere are dropped, so the row stays small. */
export function nextRemindersState(before: RemindersState, now: Date, run: { done: Days; told: Days }): RemindersState {
  const yesterday = new Date(now.getTime() - 24 * 3600_000).toISOString().slice(0, 10);
  const kept = (days: Days) => Object.fromEntries(Object.entries(days).filter(([, day]) => day >= yesterday));
  return { lastRun: now.getTime(), done: kept({ ...before.done, ...run.done }), told: kept({ ...before.told, ...run.told }) };
}
