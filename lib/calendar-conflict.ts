// Deterministic overlap / availability guard for bookings.
//
// WHY this exists: the LLM agent cannot reliably do time arithmetic
// ("does a 60-min service at 10:30 collide with an 11:00 booking?"). No
// amount of prompt instruction fixes that — the rule MUST be enforced in
// code. This module is the single source of truth for "is this slot free?"
// and is consumed by the book / availability / reschedule routes so the
// constraint can never be bypassed.
//
import type { calendar_v3 } from "@googleapis/calendar";

import { logEvent } from "@/lib/logger";
import { JERUSALEM_TZ, zonedToUTCISO } from "@/lib/tz";

/**
 * Mesure la durée d'un appel Google `events.list` et la logge (fire-and-forget
 * pour ne pas ajouter de latence à la mesure). Visible dans /dashboard/logs
 * (source=calendar, event=google_events_list_latency). Sert à décider si un
 * cache/miroir DB des créneaux occupés vaut le coup vs la latence réelle.
 */
async function timedEventsList(
  calendar: calendar_v3.Calendar,
  params: calendar_v3.Params$Resource$Events$List,
  op: string,
) {
  const t0 = Date.now();
  try {
    const res = await calendar.events.list(params);
    const ms = Date.now() - t0;
    void logEvent({
      source: "calendar",
      event: "google_events_list_latency",
      level: ms > 800 ? "warn" : "info",
      message: `events.list ${op} → ${ms}ms (${res.data.items?.length ?? 0} events)`,
      metadata: { op, ms, calendarId: params.calendarId, count: res.data.items?.length ?? 0 },
    });
    return res;
  } catch (e) {
    const ms = Date.now() - t0;
    void logEvent({
      source: "calendar",
      event: "google_events_list_error",
      level: "error",
      message: `events.list ${op} échoué après ${ms}ms : ${(e as Error).message?.slice(0, 150)}`,
      metadata: { op, ms, calendarId: params.calendarId },
    });
    throw e;
  }
}

// Business hours (wall clock in the account's zone: Asia/Jerusalem unless the
// account has its own, G2 lib/account-timezone.ts). Slots sit on a 30-min grid;
// a candidate start is only valid if the FULL service duration fits before
// closing time. Kept here so book + availability agree on the same window.
const OPEN_HOUR = 9;
const CLOSE_HOUR = 18;
const GRID_MIN = 30;
// Hide slots starting in <30 min: by the time la cliente confirme et qu'on
// book, "dans 5 min" est déjà passé.
const SLOT_BUFFER_MS = 30 * 60_000;

export interface CalendarConflict {
  summary: string;
  start: string; // ISO dateTime
  end: string; // ISO dateTime
}

export interface BusyInterval {
  s: number; // start epoch ms
  e: number; // end epoch ms
}

/**
 * Do [aS, aE) and [bS, bE) overlap? Edge-touching is NOT an overlap: an event
 * ending exactly when another starts is fine. This is the single predicate
 * the whole module relies on — pure + unit-tested in scripts/tests.
 */
export function intervalsOverlap(
  aS: number,
  aE: number,
  bS: number,
  bE: number,
): boolean {
  return aS < bE && aE > bS;
}

/**
 * Pure slot generator: given busy intervals (epoch ms), return the "HH:MM"
 * starts on `date` where a `durationMin` service fits within business hours
 * without overlapping. `nowMs` drives the "too soon / past" buffer — passed
 * in (not read from the clock) so this is deterministic and testable.
 * `tz` (G2): the account's zone; the default is today's Asia/Jerusalem.
 */
export function freeSlotsFromBusy(
  date: string,
  durationMin: number,
  busy: BusyInterval[],
  nowMs: number,
  tz: string = JERUSALEM_TZ,
): string[] {
  const closeMs = new Date(
    zonedToUTCISO(date, `${String(CLOSE_HOUR).padStart(2, "0")}:00:00`, tz),
  ).getTime();

  const slots: string[] = [];
  for (let h = OPEN_HOUR; h < CLOSE_HOUR; h++) {
    for (let m = 0; m < 60; m += GRID_MIN) {
      const hh = String(h).padStart(2, "0");
      const mm = String(m).padStart(2, "0");
      const startMs = new Date(
        zonedToUTCISO(date, `${hh}:${mm}:00`, tz),
      ).getTime();
      const endMs = startMs + durationMin * 60_000;
      if (endMs > closeMs) continue; // service would run past closing
      if (startMs <= nowMs + SLOT_BUFFER_MS) continue; // too soon / past
      const clash = busy.some((b) => intervalsOverlap(startMs, endMs, b.s, b.e));
      if (!clash) slots.push(`${hh}:${mm}`);
    }
  }
  return slots;
}

/**
 * G1: a place's opening window on one day ("HH:MM" wall clock in `tz`). When
 * a route passes one, slots are the 30-min grid (:00 / :30) clipped to
 * [open, close) instead of the fixed 09:00-18:00. Absent = today's code path,
 * untouched.
 */
export interface SlotWindow {
  open: string;
  close: string;
  tz: string;
}

/** freeSlotsFromBusy within a place's window (the same grid, buffer and overlap rule). Pure. */
export function freeSlotsInWindow(
  date: string,
  durationMin: number,
  busy: BusyInterval[],
  nowMs: number,
  win: SlotWindow,
): string[] {
  const [oh, om] = win.open.split(":").map(Number);
  const [ch, cm] = win.close.split(":").map(Number);
  const openMin = oh * 60 + om;
  const closeMin = ch * 60 + cm;
  const slots: string[] = [];
  for (let t = Math.ceil(openMin / GRID_MIN) * GRID_MIN; t + durationMin <= closeMin; t += GRID_MIN) {
    const hh = String(Math.floor(t / 60)).padStart(2, "0");
    const mm = String(t % 60).padStart(2, "0");
    const startMs = new Date(zonedToUTCISO(date, `${hh}:${mm}:00`, win.tz)).getTime();
    const endMs = startMs + durationMin * 60_000;
    if (startMs <= nowMs + SLOT_BUFFER_MS) continue; // too soon / past
    if (!busy.some((b) => intervalsOverlap(startMs, endMs, b.s, b.e))) slots.push(`${hh}:${mm}`);
  }
  return slots;
}

/** The Google read span of a windowed day: the whole civil day in `tz`. */
function wholeDaySpan(first: string, last: string, tz: string): { timeMin: string; timeMax: string } {
  return { timeMin: zonedToUTCISO(first, "00:00:00", tz), timeMax: zonedToUTCISO(addDaysIso(last, 1), "00:00:00", tz) };
}

/** Events that actually block a slot: timed (not all-day) and not "free". */
function blockingIntervals(
  items: calendar_v3.Schema$Event[],
  excludeEventId?: string,
): BusyInterval[] {
  const out: BusyInterval[] = [];
  for (const ev of items) {
    if (excludeEventId && ev.id === excludeEventId) continue;
    if (ev.transparency === "transparent") continue; // marked "free" → ignore
    const s = ev.start?.dateTime ? new Date(ev.start.dateTime).getTime() : null;
    const e = ev.end?.dateTime ? new Date(ev.end.dateTime).getTime() : null;
    if (s == null || e == null) continue; // all-day (date-only) → not a slot block
    out.push({ s, e });
  }
  return out;
}

/**
 * Existing events overlapping [date+time, +durationMin) in `calendarId`.
 * Edge-touching is allowed: an event ending at 11:00 does NOT conflict with a
 * booking starting at 11:00. `excludeEventId` lets reschedule ignore the event
 * being moved. Empty array ⇒ the slot is free. `tz` (G2): the zone of
 * `date` + `time` (the account's; default Asia/Jerusalem).
 */
export async function findConflicts(
  calendar: calendar_v3.Calendar,
  calendarId: string,
  date: string,
  time: string,
  durationMin: number,
  excludeEventId?: string,
  tz: string = JERUSALEM_TZ,
): Promise<CalendarConflict[]> {
  const startMs = new Date(zonedToUTCISO(date, `${time}:00`, tz)).getTime();
  const endMs = startMs + durationMin * 60_000;

  // Google's events.list timeMin is exclusive on end time and timeMax
  // exclusive on start time — which already matches our edge-touching rule —
  // but we re-check in JS to be robust to all-day events and TZ edge cases.
  const res = await timedEventsList(
    calendar,
    {
      calendarId,
      timeMin: new Date(startMs).toISOString(),
      timeMax: new Date(endMs).toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      timeZone: tz,
    },
    "findConflicts",
  );

  const conflicts: CalendarConflict[] = [];
  for (const ev of res.data.items || []) {
    if (excludeEventId && ev.id === excludeEventId) continue;
    if (ev.transparency === "transparent") continue;
    const bs = ev.start?.dateTime ? new Date(ev.start.dateTime).getTime() : null;
    const be = ev.end?.dateTime ? new Date(ev.end.dateTime).getTime() : null;
    if (bs == null || be == null) continue;
    if (intervalsOverlap(startMs, endMs, bs, be)) {
      conflicts.push({
        summary: ev.summary || "RDV",
        start: ev.start!.dateTime!,
        end: ev.end!.dateTime!,
      });
    }
  }
  return conflicts;
}

/**
 * Free start times ("HH:MM") on `date` where a `durationMin` service fits
 * entirely within business hours without overlapping any existing event.
 *
 * Fixes the bug where availability was computed on a fixed 30-min window:
 * a 60-min service was offered 11:00 whenever 11:00–11:30 was free, even if
 * 11:30–12:00 was already booked. Here the whole [start, start+duration)
 * window must be clear. `tz` (G2): the account's zone (default Asia/Jerusalem);
 * a `win` carries its own (the same account zone).
 */
export async function computeFreeSlots(
  calendar: calendar_v3.Calendar,
  calendarId: string,
  date: string,
  durationMin: number,
  win?: SlotWindow,
  tz: string = JERUSALEM_TZ,
): Promise<string[]> {
  const { timeMin, timeMax } = win
    ? wholeDaySpan(date, date, win.tz)
    : { timeMin: zonedToUTCISO(date, "08:00:00", tz), timeMax: zonedToUTCISO(date, "20:00:00", tz) };
  const res = await timedEventsList(
    calendar,
    {
      calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      timeZone: win ? win.tz : tz,
    },
    "computeFreeSlots",
  );

  const busy = blockingIntervals(res.data.items || []);
  return win ? freeSlotsInWindow(date, durationMin, busy, Date.now(), win) : freeSlotsFromBusy(date, durationMin, busy, Date.now(), tz);
}

/** How far ahead list-dates looks for a day with a free slot (one Google read). */
export const LIST_DATES_HORIZON_DAYS = 30;
/** Bounds of list-dates `count`. */
export const LIST_DATES_MIN = 1;
export const LIST_DATES_MAX = 10;

/** `iso` + `n` calendar days (YYYY-MM-DD, UTC civil arithmetic, no TZ drift). */
export function addDaysIso(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map((s) => Number(s));
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
}

/**
 * The first `count` days among `days` (YYYY-MM-DD, ascending) with at least
 * one free start for a `durationMin` service: the same slot logic as
 * computeFreeSlots (08–20 read window, 09–18 business hours, overlap guard),
 * in ONE events.list over the whole span (paged) instead of one per day.
 */
export async function datesWithFreeSlots(
  calendar: calendar_v3.Calendar,
  calendarId: string,
  days: string[],
  durationMin: number,
  count: number,
  /** G1: a place's window per day (null = closed that day). Absent = today's 09:00-18:00. */
  windows?: { tz: string; of: (day: string) => SlotWindow | null },
  /** G2: the account's zone for the 09:00-18:00 path (default Asia/Jerusalem). */
  tz: string = JERUSALEM_TZ,
): Promise<string[]> {
  if (days.length === 0 || count <= 0) return [];
  const { timeMin, timeMax } = windows
    ? wholeDaySpan(days[0], days[days.length - 1], windows.tz)
    : { timeMin: zonedToUTCISO(days[0], "08:00:00", tz), timeMax: zonedToUTCISO(days[days.length - 1], "20:00:00", tz) };
  const items: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;
  do {
    const res = await timedEventsList(
      calendar,
      {
        calendarId,
        timeMin,
        timeMax,
        singleEvents: true,
        orderBy: "startTime",
        timeZone: windows ? windows.tz : tz,
        maxResults: 2500,
        ...(pageToken ? { pageToken } : {}),
      },
      "datesWithFreeSlots",
    );
    items.push(...(res.data.items || []));
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  const busy = blockingIntervals(items);
  const now = Date.now();
  const out: string[] = [];
  for (const day of days) {
    if (out.length >= count) break;
    if (windows) {
      const win = windows.of(day);
      if (win && freeSlotsInWindow(day, durationMin, busy, now, win).length > 0) out.push(day);
      continue;
    }
    if (freeSlotsFromBusy(day, durationMin, busy, now, tz).length > 0) out.push(day);
  }
  return out;
}
