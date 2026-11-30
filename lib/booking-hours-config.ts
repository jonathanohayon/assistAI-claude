// G1c: the `calendarPlaces` key of the inbound session config. A NEW key, not
// `business`: the worker's dormant business tools read `business` and must
// stay off. Served ONLY when BOOKING_HOURS applies to the account AND it has
// at least one place; ABSENT otherwise (the payload is then byte-identical to
// before G1). Each entry: { id, name, hours } only (no address, no e-mail).
// Fail-open: a throw → the key omitted + one admin alert per account per day,
// never a failed config.

import { fireSafely } from "@/lib/agent/fire-safely";
import { calendarPlacesOf, readPlaces, validHours } from "@/lib/booking-hours";
import { bookingHoursApplies, bookingHoursMode, type BookingHoursMode } from "@/lib/booking-hours-switch";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Dedup keys: one alert per account per day for each problem (routes + config share them). */
export const bookingHoursInvalidAlertKey = (userId: string) => `booking_hours_invalid:${userId}`;
export const bookingHoursFailedAlertKey = (userId: string) => `booking_hours_failed:${userId}`;

export type HoursAlert = (args: {
  key: string;
  subject: string;
  body: string;
  dedupMs: number;
  severity?: "warning" | "critical";
}) => Promise<unknown>;

export function alertHoursInvalid(alert: HoursAlert, userId: string): void {
  void fireSafely(() =>
    alert({
      key: bookingHoursInvalidAlertKey(userId),
      subject: "Opening hours unreadable",
      body: `A place of account ${userId} has opening hours that cannot be read (malformed, or closing before opening). Its bookings use the default 09:00-18:00 window until they are fixed.`,
      dedupMs: DAY_MS,
      severity: "warning",
    }),
  );
}

export function alertHoursFailed(alert: HoursAlert, userId: string, where: string): void {
  void fireSafely(() =>
    alert({
      key: bookingHoursFailedAlertKey(userId),
      subject: "Opening hours check failed",
      body: `The opening-hours code failed for account ${userId} (${where}). Its bookings use the default 09:00-18:00 window meanwhile.`,
      dedupMs: DAY_MS,
      severity: "warning",
    }),
  );
}

/** `{ calendarPlaces }` or `{}` (see the header). Never throws. */
export function calendarPlacesField(args: {
  userId: string;
  role: string;
  business: unknown;
  alert: HoursAlert;
  mode?: BookingHoursMode;
}): { calendarPlaces?: ReturnType<typeof calendarPlacesOf> } {
  const mode = args.mode ?? bookingHoursMode();
  if (mode === "off") return {};
  try {
    if (!bookingHoursApplies(mode, args.role === "admin")) return {};
    const calendarPlaces = calendarPlacesOf(args.business);
    if (calendarPlaces.length === 0) return {};
    if (readPlaces(args.business).some((p) => !validHours(p.hours))) alertHoursInvalid(args.alert, args.userId);
    return { calendarPlaces };
  } catch {
    alertHoursFailed(args.alert, args.userId, "session config");
    return {};
  }
}
