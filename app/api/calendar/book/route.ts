import { NextRequest, NextResponse } from "next/server";

import { parseBookingRequest } from "@/lib/booking-request";
import { computeFreeSlots, findConflicts } from "@/lib/calendar-conflict";
import { AGENT_CALLER_UNAUTHORIZED_BODY, requireAgentCaller, resolveAgentCallerGoogle } from "@/lib/google";
import { logEvent } from "@/lib/logger";
import { phoneFields } from "@/lib/event-pii";
import { callIdMeta } from "@/lib/call-id";
import { atPlace, eventPlaceLine, eventTitle, noteIgnoredCenter, resolvePlace } from "@/lib/booking-place";
import { bookingHoursGate, planDay, withPlaceLabel } from "@/lib/booking-hours-load";
import { JERUSALEM_TZ, addMinutesJerusalem, jerusalemToUTCISO } from "@/lib/tz";

export async function POST(req: NextRequest) {
  // No internal secret and no session → 401 before anything else.
  const gate = await requireAgentCaller(req);
  if (!gate.ok) return gate.response;
  const raw = await req.json().catch(() => null);
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const parsed = parseBookingRequest(raw);
  if (!parsed.ok) {
    await logEvent({
      source: "calendar",
      event: "book_invalid",
      message: `Réservation refusée — ${parsed.error}`,
      level: "warn",
    });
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
  try {
    const slotMs = new Date(jerusalemToUTCISO(date, `${time}:00`)).getTime();
    if (slotMs < Date.now() - 5 * 60_000) {
      await logEvent({
        source: "calendar",
        event: "book_past",
        message: `Réservation refusée : créneau dans le passé (${date} ${time})`,
        level: "warn",
        metadata: { name, ...phoneFields("phone", phone), date, time },
      });
      return NextResponse.json(
        {
          error: `Le créneau ${date} ${time} est déjà passé. Propose un horaire futur.`,
        },
        { status: 400 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: `Date/heure invalide : ${date} ${time}` },
      { status: 400 },
    );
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

  // G1: the place's opening hours (BOOKING_HOURS; off = today's path, no
  // read). Closed day / outside the hours → 409 before any Google call.
  const hours = await bookingHoursGate(caller.userId, body);
  if (hours.kind === "refuse") return NextResponse.json(hours.body, { status: hours.status });
  const day = planDay(hours, date, time, duration);
  if (day.kind === "refuse") {
    await logEvent({
      source: "calendar",
      event: "book_outside_hours",
      message: `Réservation refusée : ${String(day.body.error)} (${date} ${time})`,
      level: "warn",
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
    );
    if (conflicts.length > 0) {
      const slots = await computeFreeSlots(
        caller.calendar,
        caller.calendarId,
        date,
        duration,
        win,
      );
      await logEvent({
        source: "calendar",
        event: "book_conflict",
        message: `Réservation refusée : chevauchement (${date} ${time}, ${duration} min)`,
        level: "warn",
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
    await logEvent({
      source: "calendar",
      event: "book_conflict_check_failed",
      message: `Vérification créneau échouée : ${msg.slice(0, 200)}`,
      level: "error",
      metadata: { name, ...phoneFields("phone", phone), date, time, duration, error: msg },
    });
    return NextResponse.json(
      { error: `Impossible de vérifier la disponibilité : ${msg}` },
      { status: 502 },
    );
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
        start: { dateTime: `${date}T${time}:00`, timeZone: JERUSALEM_TZ },
        end: {
          dateTime: `${endParts.date}T${endParts.time}:00`,
          timeZone: JERUSALEM_TZ,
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
    await logEvent({
      source: "calendar",
      event: "book_failed",
      message: `Réservation échouée : ${msg.slice(0, 200)}`,
      level: "error",
      metadata: { name, ...phoneFields("phone", phone), date, time, error: msg },
    });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
