import { NextRequest, NextResponse } from "next/server";

import { agentRouteErrorResponse } from "@/lib/api/safe-error";
import { AGENT_CALLER_UNAUTHORIZED_BODY, requireAgentCaller, resolveAgentCallerGoogle } from "@/lib/google";
import { invalidDateError, isRealIsoDate } from "@/lib/iso-date";
import { callerTimeZone } from "@/lib/booking-hours-load";
import { clientNumberKey, textHasNumber } from "@/lib/client-number-match";
import { zonedToUTCISO } from "@/lib/tz";

/** Read by the agent, which asks the caller again. */
const INCOMPLETE = { error: "phone_incomplete", message: "Demande à la personne son numéro de téléphone complet." };

export async function POST(req: NextRequest) {
  // No internal secret and no session → 401 before anything else.
  const gate = await requireAgentCaller(req);
  if (!gate.ok) return gate.response;
  const { phone, date } = await req.json();

  if (!phone) {
    return NextResponse.json({ error: "Téléphone requis" }, { status: 400 });
  }
  // Whole numbers only.
  const key = clientNumberKey(phone);
  if (!key) return NextResponse.json(INCOMPLETE, { status: 400 });
  // A date that does not exist (2026-02-30) would be rolled over to another
  // day by zonedToUTCISO: refuse it before any tenant or Google lookup.
  if (date && !isRealIsoDate(date)) {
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
  // G2: the account's zone (NULL = Asia/Jerusalem): the day's bounds and the
  // offsets Google writes in the returned start / end.
  const tz = callerTimeZone(caller);

  let timeMin: string;
  let timeMax: string;
  if (date) {
    timeMin = zonedToUTCISO(date, "00:00:00", tz);
    timeMax = zonedToUTCISO(date, "23:59:59", tz);
  } else {
    const now = new Date();
    timeMin = now.toISOString();
    const future = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    timeMax = future.toISOString();
  }

  try {
    const res = await caller.calendar.events.list({
      calendarId: caller.calendarId,
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 50,
      timeZone: tz,
    });

    const events = (res.data.items || [])
      .filter((e) => textHasNumber(e.description, key))
      .map((e) => ({
        eventId: e.id,
        summary: e.summary,
        start: e.start?.dateTime,
        end: e.end?.dateTime,
      }));

    return NextResponse.json({ events });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur calendrier";
    // W2: a tenant session gets a fixed code (detail to the log + the admin-only
    // event); the worker keeps today's body byte-identical (call path).
    return agentRouteErrorResponse(req, { error: msg }, { code: "calendar_unavailable", route: "calendar/find", error: err, userId: caller.mode === "tenant" ? caller.userId : null, status: 500 });
  }
}
