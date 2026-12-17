import { NextRequest, NextResponse } from "next/server";

import { agentRouteErrorResponse } from "@/lib/api/safe-error";
import { parseBookingRequest } from "@/lib/booking-request";
import { computeFreeSlots, findConflicts } from "@/lib/calendar-conflict";
import { AGENT_CALLER_UNAUTHORIZED_BODY, requireAgentCaller, resolveAgentCallerGoogle, type AgentCallerGoogle } from "@/lib/google";
import { classifyGoogleFailure } from "@/lib/google-failure";
import { logEvent } from "@/lib/logger";
import { phoneFields } from "@/lib/event-pii";
import { callIdMeta } from "@/lib/call-id";
import { atPlace, eventPlaceLine, eventTitle, noteIgnoredCenter, resolvePlace } from "@/lib/booking-place";
import { bookingHoursGate, callerTimeZone, planDay, slotIsPast, withPlaceLabel } from "@/lib/booking-hours-load";
import { JERUSALEM_TZ, addMinutesJerusalem } from "@/lib/tz";

export async function POST(req: NextRequest) {
  // No internal secret and no session → 401 before anything else.
  const gate = await requireAgentCaller(req);
  if (!gate.ok) return gate.response;
  const raw = await req.json().catch(() => null);
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const parsed = parseBookingRequest(raw);
  if (!parsed.ok) {
    // A tenant event is written on its account only (#706 / #708 scrubs reach
    // no row without a user_id): the caller is resolved for the event alone,
    // the answer stays the 400 below whatever it resolves to. No account → no
    // event.
    const who = await resolveAgentCallerGoogle(req).catch(() => null);
    if (who?.mode === "tenant") {
      await logEvent({
        source: "calendar",
        event: "book_invalid",
        message: `Réservation refusée — ${parsed.error}`,
        level: "warn",
        userId: who.userId,
      });
    }
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { name, phone, email, date, time, duration, description } =
    parsed.value;

  // Where (lib/booking-place.ts): a `location` from the tenant's own sheet,
  // or none. No weekday rule for either request shape; a legacy `center` key
  // is ignored. (The date itself is already a real date: parseBookingRequest.)
  const requested = resolvePlace(body);
  noteIgnoredCenter("book", requested);

  // Refuse bookings in the past (with 5-min grace for clock skew). The agent
  // should never propose a passé créneau, but if it does, we block here.
  // G2: "past" is judged in the account's zone, known once the caller is
  // resolved. The Asia/Jerusalem verdict is computed here (an unparsable slot
  // → 400 here, as before) and, for a caller that is not a resolved account,
  // answered BEFORE its routing error, as before G2.
  let pastInDefaultZone: boolean;
  try {
    pastInDefaultZone = slotIsPast(date, time, JERUSALEM_TZ);
  } catch {
    return NextResponse.json(
      { error: `Date/heure invalide : ${date} ${time}` },
      { status: 400 },
    );
  }
  // The caller's data belongs to the account: an events row without a
  // user_id is reached by neither scrub (#706 at deletion, #708 orphans).
  // No account resolved (unknown number, routing error) → no event at all.
  const pastResponse = async (userId: string | null) => {
    if (userId) {
      await logEvent({
        source: "calendar",
        event: "book_past",
        message: `Réservation refusée : créneau dans le passé (${date} ${time})`,
        level: "warn",
        userId,
        metadata: { name, ...phoneFields("phone", phone), date, time },
      });
    }
    return NextResponse.json(
      {
        error: `Le créneau ${date} ${time} est déjà passé. Propose un horaire futur.`,
      },
      { status: 400 },
    );
  };

  let caller: AgentCallerGoogle;
  try {
    caller = await resolveAgentCallerGoogle(req);
  } catch (err) {
    if (pastInDefaultZone) return pastResponse(null);
    throw err;
  }
  if (pastInDefaultZone && caller.mode !== "tenant") return pastResponse(null);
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

  // G2: the account's zone (NULL = Asia/Jerusalem: the verdict above).
  const tz = callerTimeZone(caller);
  if (tz === JERUSALEM_TZ ? pastInDefaultZone : slotIsPast(date, time, tz)) return pastResponse(caller.mode === "tenant" ? caller.userId : null);

  // G1: the place's opening hours (BOOKING_HOURS; off = today's path, no
  // read). Closed day / outside the hours → 409 before any Google call.
  const hours = await bookingHoursGate(caller.userId, body, undefined, tz);
  if (hours.kind === "refuse") return NextResponse.json(hours.body, { status: hours.status });
  const day = planDay(hours, date, time, duration);
  if (day.kind === "refuse") {
    await logEvent({
      source: "calendar",
      event: "book_outside_hours",
      message: `Réservation refusée : ${String(day.body.error)} (${date} ${time})`,
      level: "warn",
      userId: caller.mode === "tenant" ? caller.userId : null,
      metadata: { date, time, duration, code: day.body.error },
    });
    return NextResponse.json(day.body, { status: day.status });
  }
  const win = day.kind === "window" ? day.win : undefined;
  const { place } = withPlaceLabel(hours, requested);
  const placeField = { location: place.label };

  const endParts = addMinutesJerusalem(date, time, duration);

  // Deterministic overlap guard — THE rule that the prompt cannot enforce.
  // Re-check the live calendar with the ACTUAL service duration right before
  // inserting (closes the TOCTOU gap between check_availability and book).
  try {
    const conflicts = await findConflicts(
      caller.calendar,
      caller.calendarId,
      date,
      time,
      duration,
      undefined,
      tz,
    );
    if (conflicts.length > 0) {
      const slots = await computeFreeSlots(
        caller.calendar,
        caller.calendarId,
        date,
        duration,
        win,
        tz,
      );
      await logEvent({
        source: "calendar",
        event: "book_conflict",
        message: `Réservation refusée : chevauchement (${date} ${time}, ${duration} min)`,
        level: "warn",
        userId: caller.mode === "tenant" ? caller.userId : null,
        metadata: { name, ...phoneFields("phone", phone), date, time, duration, conflicts },
      });
      return NextResponse.json(
        {
          error: "slot_conflict",
          message:
            slots.length > 0
              ? `Le créneau ${time} (${duration} min) chevauche un rendez-vous existant le ${date}. Créneaux libres : ${slots.join(", ")}.`
              : `Le créneau ${time} (${duration} min) chevauche un rendez-vous existant et il n'y a plus de place le ${date}.`,
          available_slots: slots,
        },
        { status: 409 },
      );
    }
  } catch (err) {
    // Don't book blind if the conflict check itself fails — surface the error.
    const msg = err instanceof Error ? err.message : "Erreur vérification créneau";
    // A closed code (lib/google-failure.ts), never the error's text: Google's
    // message may quote the request (the caller's name, number, address).
    const outcome = classifyGoogleFailure(err, "calendar");
    await logEvent({
      source: "calendar",
      event: "book_conflict_check_failed",
      message: `Vérification créneau échouée : ${outcome}`,
      level: "error",
      userId: caller.mode === "tenant" ? caller.userId : null,
      metadata: { name, ...phoneFields("phone", phone), date, time, duration, outcome },
    });
    // W2: a tenant session gets a fixed code (detail to the log + the admin-only
    // event); the worker keeps today's body byte-identical (call path).
    return agentRouteErrorResponse(req, { error: `Impossible de vérifier la disponibilité : ${msg}` }, { code: "calendar_unavailable", route: "calendar/book:conflict-check", error: err, userId: caller.mode === "tenant" ? caller.userId : null, status: 502 });
  }

  try {
    const event = await caller.calendar.events.insert({
      calendarId: caller.calendarId,
      requestBody: {
        summary: eventTitle(place, name),
        description: [
          description || "Rendez-vous",
          eventPlaceLine(place),
          `Tel : ${phone}`,
          email ? `Email : ${email}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        start: { dateTime: `${date}T${time}:00`, timeZone: tz },
        end: {
          dateTime: `${endParts.date}T${endParts.time}:00`,
          timeZone: tz,
        },
      },
    });

    await logEvent({
      source: "calendar",
      event: "book_success",
      message: `RDV créé : ${name} · ${date} ${time}${place.label ? ` · ${place.label}` : ""}`,
      // Attributed to the tenant: the dashboard counts real bookings from it.
      ...(caller.mode === "tenant" ? { userId: caller.userId } : {}),
      metadata: {
        ...callIdMeta(req),
        eventId: event.data.id,
        name,
        ...phoneFields("phone", phone),
        date,
        time,
        duration,
        ...placeField,
      },
    });

    return NextResponse.json({
      success: true,
      eventId: event.data.id,
      link: event.data.htmlLink,
      ...placeField,
      summary: `RDV confirmé le ${date} à ${time} pour ${name}${atPlace(place)}`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur calendrier";
    // A closed code (lib/google-failure.ts), never the error's text: Google's
    // message may quote the request (the caller's name, number, address).
    // The scrubbed detail goes to the admin-only safe_error_detail event
    // (agentRouteErrorResponse below, for a session) and the server log.
    const outcome = classifyGoogleFailure(err, "calendar");
    await logEvent({
      source: "calendar",
      event: "book_failed",
      message: `Réservation échouée : ${outcome}`,
      level: "error",
      userId: caller.mode === "tenant" ? caller.userId : null,
      metadata: { name, ...phoneFields("phone", phone), date, time, outcome },
    });
    // W2: a tenant session gets a fixed code (detail to the log + the admin-only
    // event); the worker keeps today's body byte-identical (call path).
    return agentRouteErrorResponse(req, { error: msg }, { code: "calendar_unavailable", route: "calendar/book", error: err, userId: caller.mode === "tenant" ? caller.userId : null, status: 500 });
  }
}
