import { NextRequest, NextResponse } from "next/server";

import { accountTimeZone } from "@/lib/account-timezone";
import { agentRouteErrorResponse } from "@/lib/api/safe-error";
import { AGENT_CALLER_UNAUTHORIZED_BODY, requireAgentCaller, resolveAgentCallerGoogle } from "@/lib/google";
import { classifyGoogleFailure } from "@/lib/google-failure";
import { logEvent } from "@/lib/logger";
import { callIdMeta } from "@/lib/call-id";
import { cancelledAppointmentMeta } from "@/lib/client-confirm/core";

export async function POST(req: NextRequest) {
  // No internal secret and no session → 401 before anything else.
  const gate = await requireAgentCaller(req);
  if (!gate.ok) return gate.response;
  const { eventId } = await req.json();

  if (!eventId) {
    return NextResponse.json({ error: "eventId requis" }, { status: 400 });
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

  // The appointment being cancelled (date, time, place), read BEFORE the
  // delete so the client confirm can state it (lib/client-confirm). The
  // delete alone returns nothing. A failed read changes nothing else: the
  // cancel goes on and the event is logged without a date, as before.
  let appointment: ReturnType<typeof cancelledAppointmentMeta> = null;
  try {
    const existing = await caller.calendar.events.get({ calendarId: caller.calendarId, eventId });
    appointment = cancelledAppointmentMeta(existing.data, accountTimeZone({ id: caller.userId, timeZone: caller.timeZone }));
  } catch {
    appointment = null;
  }

  try {
    await caller.calendar.events.delete({
      calendarId: caller.calendarId,
      eventId,
    });
    await logEvent({
      source: "calendar",
      event: "cancel_success",
      message: `RDV annulé`,
      // Attributed to the tenant (like book_success): the call type and the
      // dashboard read tool events by user_id.
      ...(caller.mode === "tenant" ? { userId: caller.userId } : {}),
      // Date / time / place only: no caller name or number (they live in
      // the event's title and description, which are never copied here).
      metadata: { ...callIdMeta(req), eventId, ...(appointment ?? {}) },
    });
    return NextResponse.json({ success: true, message: "RDV annulé." });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur annulation";
    // A closed code (lib/google-failure.ts), never the error's text: Google's
    // message may quote the request (the caller's name, number, address).
    const outcome = classifyGoogleFailure(err, "calendar");
    await logEvent({
      source: "calendar",
      event: "cancel_failed",
      message: `Annulation échouée : ${outcome}`,
      level: "error",
      userId: caller.mode === "tenant" ? caller.userId : null,
      metadata: { eventId, outcome },
    });
    // W2: a tenant session gets a fixed code (detail to the log + the admin-only
    // event); the worker keeps today's body byte-identical (call path).
    return agentRouteErrorResponse(req, { error: msg }, { code: "calendar_unavailable", route: "calendar/cancel", error: err, userId: caller.mode === "tenant" ? caller.userId : null, status: 500 });
  }
}
