// Switch for G1, bookings only inside each place's opening hours. Env
// BOOKING_HOURS =
//   unset / anything else = "off" (default): every calendar route and the
//     session-config payload stay byte-identical to before G1 (no account
//     read, no hours check, no `calendarPlaces` key);
//   "admin": enforced only for accounts whose role is admin;
//   "on": every account.
// Same shape as PLAN_CHECKOUT (lib/plan-checkout-switch.ts). ONE reader:
// every route and the session config go through bookingHoursMode().
export type BookingHoursMode = "off" | "admin" | "on";

export function bookingHoursMode(env: Record<string, string | undefined> = process.env): BookingHoursMode {
  const v = (env.BOOKING_HOURS ?? "").trim().toLowerCase();
  return v === "admin" || v === "on" ? v : "off";
}

/** Whether the opening hours apply to THIS account. */
export function bookingHoursApplies(mode: BookingHoursMode, accountIsAdmin: boolean): boolean {
  return mode === "on" || (mode === "admin" && accountIsAdmin);
}
