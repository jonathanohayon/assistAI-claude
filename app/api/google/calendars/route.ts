import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId } from "@/lib/api/auth-guards";
import { recordSafeErrorDetail } from "@/lib/api/safe-error";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { getTenantGoogleClients } from "@/lib/google";

// GET /api/google/calendars[?asUserId=<uuid>]
// Returns the list of calendars the user has access to, so the dashboard can
// render a picker. Requires an active OAuth session (refresh token in DB).
// Returns { ok: false, reason: "not_connected" | "reconnect_required" | "fetch_failed" } when
// the call fails, so the UI can prompt a reconnect.
//
// `asUserId` autorisé pour admin uniquement → liste les calendriers du
// tenant cible (pour /admin/users/[id]/calendar).
export async function GET(req: NextRequest) {
  const scope = await resolveTargetUserId(req);
  if ("unauthorized" in scope) {
    return NextResponse.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }
  if ("unverified" in scope) return unverifiedRefusal();
  if ("forbidden" in scope) {
    return NextResponse.json({ ok: false, reason: "forbidden" }, { status: 403 });
  }

  const clients = await getTenantGoogleClients(scope.userId);
  if (!clients) {
    return NextResponse.json({ ok: false, reason: "not_connected" }, { status: 200 });
  }

  try {
    const res = await clients.calendar.calendarList.list({
      minAccessRole: "writer",
      showHidden: false,
      maxResults: 100,
    });
    const items = (res.data.items ?? []).map((c) => ({
      id: c.id ?? "",
      summary: c.summary ?? "(sans titre)",
      primary: Boolean(c.primary),
      timeZone: c.timeZone ?? null,
    }));
    return NextResponse.json({
      ok: true,
      calendars: items,
      selectedId: clients.calendarId,
    });
  } catch (e) {
    // W2: the reason is a fixed code (the picker reads it); Google's text goes
    // to the log + the admin-only event, never on the wire. A dead refresh
    // token is "reconnect_required" (the word "invalid_grant" is Google's).
    const reason = isInvalidGrant(e) ? "reconnect_required" : "fetch_failed";
    await recordSafeErrorDetail({ code: "calendar_unavailable", route: `google/calendars:${reason}`, error: e, userId: scope.userId });
    return NextResponse.json({ ok: false, reason }, { status: 200 });
  }
}

/**
 * A revoked / expired refresh token: the token endpoint's `invalid_grant`
 * code (gaxios: response.data.error), else the same code in the message.
 */
function isInvalidGrant(e: unknown): boolean {
  const data = (e as { response?: { data?: unknown } } | null)?.response?.data;
  if (data && typeof data === "object" && (data as { error?: unknown }).error === "invalid_grant") return true;
  return e instanceof Error && /\binvalid_grant\b/i.test(e.message);
}
