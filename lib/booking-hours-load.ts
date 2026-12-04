// G1b: the opening-hours gate of the calendar routes (availability,
// list-dates, book, reschedule). SERVER-ONLY.
//
// BOOKING_HOURS off (default) → { kind: "today" } before ANY read: the routes
// run exactly as before G1. Otherwise the account (role, language, places) is
// read once and the pure rules of lib/booking-hours.ts decide.
//
// FAIL-OPEN: any throw in this code (the account read, a malformed stored
// JSON, the pure rules) → today's behaviour (09:00-18:00, no hours check) +
// ONE admin alert per account per day. Never a 500 to the caller. An invalid
// place (malformed hours, close <= open) is also today's behaviour + one
// alert per account per day. A valid place with valid hours IS enforced.

import { eq } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import {
  bookingLang,
  checkHours,
  dayWindow,
  readPlaces,
  refusalResponse,
  resolveCentre,
  type BookingLang,
  type CalendarPlace,
} from "@/lib/booking-hours";
import type { PlaceResult } from "@/lib/booking-place";
import { alertHoursFailed, alertHoursInvalid } from "@/lib/booking-hours-config";
import { bookingHoursApplies, bookingHoursMode, type BookingHoursMode } from "@/lib/booking-hours-switch";
import { LIST_DATES_HORIZON_DAYS, type SlotWindow } from "@/lib/calendar-conflict";
import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import { accountTimeZone } from "@/lib/account-timezone";
import { JERUSALEM_TZ, zonedToUTCISO, zonedToday } from "@/lib/tz";

export interface BookingAccount {
  role: string;
  primaryLanguage: string;
  business: unknown;
}

async function loadAccount(userId: string): Promise<BookingAccount | null> {
  const [row] = await db
    .select({ role: users.role, primaryLanguage: agentConfigs.primaryLanguage, business: agentConfigs.business })
    .from(users)
    .innerJoin(agentConfigs, eq(agentConfigs.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

/**
 * Injection seam for the route tests (no DB, no alert sent). Production code
 * never reassigns these.
 */
export const bookingHoursDeps = {
  loadAccount: (userId: string) => loadAccount(userId),
  alert: (args: Parameters<typeof alertAdmins>[0]) => alertAdmins(args),
  now: () => Date.now(),
};

/**
 * G2: the zone of a resolved calendar caller (its stored users.time_zone, read
 * with its Google clients). NULL / absent = Asia/Jerusalem; an invalid stored
 * value = Asia/Jerusalem + one admin alert per account per day. Never throws.
 */
export function callerTimeZone(caller: { userId: string; timeZone?: string | null; site?: string | null }): string {
  // F4: `site` carries the vox display-only rule (lib/account-timezone.ts).
  return accountTimeZone({ id: caller.userId, timeZone: caller.timeZone, site: caller.site }, bookingHoursDeps.alert);
}

/**
 * Is the wall-clock slot `date` `time` in `tz` more than 5 minutes in the
 * past (the book / reschedule grace for clock skew)? Throws on an unparsable
 * date or time (the routes answer 400).
 */
export function slotIsPast(date: string, time: string, tz: string): boolean {
  const slotMs = new Date(zonedToUTCISO(date, `${time}:00`, tz)).getTime();
  return slotMs < Date.now() - 5 * 60_000;
}

export type HoursGate =
  /** Today's behaviour: no hours check, the 09:00-18:00 slots. */
  | { kind: "today" }
  /** Refused before any calendar read (unknown_location / location_required). */
  | { kind: "refuse"; status: number; body: Record<string, unknown> }
  /** A valid place: its hours are enforced. */
  | { kind: "place"; userId: string; place: CalendarPlace; lang: BookingLang; tz: string };

/**
 * The gate of one request: the switch, the account, the place. Never throws.
 * `tz` (G2): the account's zone, resolved by the route (lib/account-timezone.ts
 * accountTimeZone); Asia/Jerusalem when the account has none.
 */
export async function bookingHoursGate(
  userId: string,
  body: Record<string, unknown>,
  mode: BookingHoursMode = bookingHoursMode(),
  tz: string = JERUSALEM_TZ,
): Promise<HoursGate> {
  if (mode === "off") return { kind: "today" };
  try {
    const account = await bookingHoursDeps.loadAccount(userId);
    if (!account) return { kind: "today" };
    if (!bookingHoursApplies(mode, account.role === "admin")) return { kind: "today" };
    const places = readPlaces(account.business);
    const choice = resolveCentre(body, places);
    const lang = bookingLang(account.primaryLanguage);
    switch (choice.kind) {
      case "none":
        return { kind: "today" };
      case "invalid":
        alertHoursInvalid(bookingHoursDeps.alert, userId);
        return { kind: "today" };
      case "unknown_location":
        return { kind: "refuse", ...refusalResponse({ code: "unknown_location" }, lang) };
      case "location_required":
        return { kind: "refuse", ...refusalResponse({ code: "location_required", names: places.map((p) => p.name) }, lang) };
      case "place":
        return { kind: "place", userId, place: choice.place, lang, tz };
    }
  } catch {
    alertHoursFailed(bookingHoursDeps.alert, userId, "account / place");
    return { kind: "today" };
  }
}

export type DayPlan =
  /** Today's behaviour for this date (no window). */
  | { kind: "today" }
  | { kind: "refuse"; status: number; body: Record<string, unknown> }
  /** Inside the hours: the place's window of that date for the slot reads. */
  | { kind: "window"; win: SlotWindow };

/**
 * The hours decision for one date (and, for book / reschedule, one time and
 * duration). Never throws: a throw → today's behaviour + one alert.
 */
export function planDay(gate: HoursGate, date: string, time: string | null, duration: number): DayPlan {
  if (gate.kind !== "place") return { kind: "today" };
  try {
    const today = zonedToday(gate.tz, bookingHoursDeps.now());
    const refusal = checkHours(gate.place, date, time, duration, { today, horizonDays: LIST_DATES_HORIZON_DAYS });
    if (refusal) return { kind: "refuse", ...refusalResponse(refusal, gate.lang) };
    const w = dayWindow(gate.place, date)!;
    return { kind: "window", win: { open: w.open, close: w.close, tz: gate.tz } };
  } catch {
    alertHoursFailed(bookingHoursDeps.alert, gate.userId, "day check");
    return { kind: "today" };
  }
}

/** list-dates: the per-day windows of the place (null = closed), or undefined for today's behaviour. */
export function placeWindows(gate: HoursGate): { tz: string; of: (day: string) => SlotWindow | null } | undefined {
  if (gate.kind !== "place") return undefined;
  const { place, tz } = gate;
  return {
    tz,
    of: (day) => {
      const w = dayWindow(place, day);
      return w ? { open: w.open, close: w.close, tz } : null;
    },
  };
}

/**
 * The request's place with the enforced place's name when the request named
 * none (a `location_id`, or the single place): titles and echoes then carry
 * the real place. Unchanged for every other gate.
 */
export function withPlaceLabel(gate: HoursGate, placed: PlaceResult): PlaceResult {
  if (gate.kind !== "place" || placed.place.label !== null) return placed;
  return { ...placed, place: { kind: "location", label: gate.place.name } };
}
