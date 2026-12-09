import { NextRequest, NextResponse } from "next/server";

import { agentRouteErrorResponse } from "@/lib/api/safe-error";
import { computeFreeSlots } from "@/lib/calendar-conflict";
import { AGENT_CALLER_UNAUTHORIZED_BODY, requireAgentCaller, resolveAgentCallerGoogle } from "@/lib/google";
import { noteIgnoredCenter, oldWorkerLabel, resolvePlace } from "@/lib/booking-place";
import { bookingHoursGate, callerTimeZone, planDay, withPlaceLabel } from "@/lib/booking-hours-load";
import { invalidDateError, isRealIsoDate } from "@/lib/iso-date";

export async function POST(req: NextRequest) {
  // No internal secret and no session → 401 before anything else.
  const gate = await requireAgentCaller(req);
  if (!gate.ok) return gate.response;
  const body = (await req.json()) as Record<string, unknown>;
  const { date, duration } = body as { date?: string; duration?: number };
  // The tenant's own place (`location`), or none. No weekday rule, no centre
  // label, for either request shape (lib/booking-place.ts).
  const requested = resolvePlace(body);
  noteIgnoredCenter("availability", requested);
  // Slots must fit the requested service length, not a fixed 30 min.
  const durationMin =
    typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 30;

  if (!date) {
    return NextResponse.json(
      { error: "date requise (YYYY-MM-DD)" },
      { status: 400 },
    );
  }
  // A date that does not exist (2026-02-30) is refused, never rolled over.
  if (!isRealIsoDate(date)) {
    return NextResponse.json({ error: invalidDateError(date) }, { status: 400 });
  }

  const caller = await resolveAgentCallerGoogle(req);
  if (caller.mode === "anonymous") {
    // Unreachable behind the gate above; kept so no path can use a client.
    return NextResponse.json(AGENT_CALLER_UNAUTHORIZED_BODY, { status: 401 });
  }
  if (caller.mode === "user_no_google") {
    return NextResponse.json(
      { error: "Google Calendar non connecté pour ce compte." },
      { status: 409 },
    );
  }
  if (caller.mode === "unknown_tenant") {
    return NextResponse.json(
      { error: `Tenant inconnu pour ${caller.dialedPhone || "(numéro absent)"}` },
      { status: 404 },
    );
  }

  // G2: the account's zone (NULL = Asia/Jerusalem, today's slots).
  const tz = callerTimeZone(caller);
  // G1: the place's opening hours (BOOKING_HOURS; off = today's path, no read).
  const hours = await bookingHoursGate(caller.userId, body, undefined, tz);
  if (hours.kind === "refuse") return NextResponse.json(hours.body, { status: hours.status });
  const day = planDay(hours, date, null, durationMin);
  if (day.kind === "refuse") return NextResponse.json(day.body, { status: day.status });
  const placed = withPlaceLabel(hours, requested);
  const location = placed.place.label;

  try {
    // Slot generation + overlap is centralised so book/availability agree and
    // the full service duration is respected (not a hardcoded 30-min window).
    const slots = await computeFreeSlots(
      caller.calendar,
      caller.calendarId,
      date,
      durationMin,
      day.kind === "window" ? day.win : undefined,
      tz,
    );

    return NextResponse.json({
      date,
      location,
      // Old-worker body only: the neutral label its texts interpolate.
      ...oldWorkerLabel(placed),
      available_slots: slots,
      ...(slots.length === 0 ? { reason: `Plus de créneau disponible pour le ${date}.` } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur calendrier";
    // W2: a tenant session gets a fixed code (detail to the log + the admin-only
    // event); the worker keeps today's body byte-identical (call path).
    return agentRouteErrorResponse(req, { error: msg }, { code: "calendar_unavailable", route: "calendar/availability", error: err, userId: caller.mode === "tenant" ? caller.userId : null, status: 500 });
  }
}
