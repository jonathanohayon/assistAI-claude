import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId } from "@/lib/api/auth-guards";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { getTenantGoogleClients } from "@/lib/google";
import { accountTimeZone } from "@/lib/account-timezone";
import { receptionOnlyRefusal } from "@/lib/api/site-guard";

interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  description: string;
  link: string;
}

// All routes here read/write the *connected user's own* Google Calendar via
// their stored refresh_token. If the user hasn't connected Google, we refuse
// (409) rather than silently falling back to the admin's calendar.
//
// `?asUserId=<uuid>` autorisé pour admin uniquement → opère sur le
// Google Calendar du tenant cible. Permet aux pages /admin/users/[id]/*
// de réutiliser ces routes via les composants client partagés
// (resolveTargetUserId centralisé dans lib/api/auth-guards).

export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return unverifiedRefusal();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const clients = await getTenantGoogleClients(r.userId);
  if (!clients) {
    return NextResponse.json({ events: [], notConnected: true });
  }

  const days = Math.min(
    Math.max(Number(req.nextUrl.searchParams.get("days") ?? "14"), 1),
    90,
  );

  const timeMin = new Date().toISOString();
  const timeMax = new Date(
    Date.now() + days * 24 * 60 * 60 * 1000,
  ).toISOString();

  const res = await clients.calendar.events.list({
    calendarId: clients.calendarId,
    timeMin,
    timeMax,
    singleEvents: true,
    orderBy: "startTime",
    timeZone: accountTimeZone({ id: r.userId, timeZone: clients.timeZone }),
    maxResults: 100,
  });

  const events: CalendarEvent[] = (res.data.items ?? []).map((e) => ({
    id: e.id ?? "",
    summary: e.summary ?? "(sans titre)",
    start: e.start?.dateTime ?? e.start?.date ?? "",
    end: e.end?.dateTime ?? e.end?.date ?? "",
    description: e.description ?? "",
    link: e.htmlLink ?? "",
  }));

  return NextResponse.json({ events });
}

// PUT /api/dashboard/calendar — body { eventId, summary?, description?,
//   start?, end? } (start/end as YYYY-MM-DD HH:mm in the account's
//   zone; absent = the appointment keeps its moment)
export async function PUT(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return unverifiedRefusal();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Site guard (lib/api/site-guard.ts, reception-only): any other site's account → 404, before anything else.
  const siteRefusal = await receptionOnlyRefusal(r.userId);
  if (siteRefusal) return siteRefusal;

  const parsed = await parseJsonBody<{
    eventId?: string;
    summary?: string;
    description?: string;
    startDate?: string;
    startTime?: string;
    endDate?: string;
    endTime?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (!body.eventId) {
    return NextResponse.json({ error: "eventId requis" }, { status: 400 });
  }

  const clients = await getTenantGoogleClients(r.userId);
  if (!clients) {
    return NextResponse.json(
      { error: "Google Calendar non connecté" },
      { status: 409 },
    );
  }

  const timeZone = accountTimeZone({ id: r.userId, timeZone: clients.timeZone });
  const patch: Record<string, unknown> = {};
  if (body.summary != null) patch.summary = body.summary;
  if (body.description != null) patch.description = body.description;
  if (body.startDate && body.startTime) {
    patch.start = {
      dateTime: `${body.startDate}T${body.startTime}:00`,
      timeZone,
    };
  }
  if (body.endDate && body.endTime) {
    patch.end = {
      dateTime: `${body.endDate}T${body.endTime}:00`,
      timeZone,
    };
  }

  try {
    const updated = await clients.calendar.events.patch({
      calendarId: clients.calendarId,
      eventId: body.eventId,
      requestBody: patch,
    });
    return NextResponse.json({
      ok: true,
      event: {
        id: updated.data.id,
        summary: updated.data.summary,
        start: updated.data.start?.dateTime,
        end: updated.data.end?.dateTime,
      },
    });
  } catch (err) {
    // Google's text never reaches the browser (lib/api/safe-error.ts).
    return safeErrorResponse({ code: "calendar_unavailable", route: "dashboard/calendar:PUT", error: err, userId: r.userId });
  }
}

// DELETE /api/dashboard/calendar?eventId=...
export async function DELETE(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return unverifiedRefusal();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Site guard (lib/api/site-guard.ts, reception-only): any other site's account → 404, before anything else.
  const siteRefusal = await receptionOnlyRefusal(r.userId);
  if (siteRefusal) return siteRefusal;

  const eventId = req.nextUrl.searchParams.get("eventId");
  if (!eventId) {
    return NextResponse.json({ error: "eventId requis" }, { status: 400 });
  }

  const clients = await getTenantGoogleClients(r.userId);
  if (!clients) {
    return NextResponse.json(
      { error: "Google Calendar non connecté" },
      { status: 409 },
    );
  }

  try {
    await clients.calendar.events.delete({
      calendarId: clients.calendarId,
      eventId,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return safeErrorResponse({ code: "calendar_unavailable", route: "dashboard/calendar:DELETE", error: err, userId: r.userId });
  }
}
