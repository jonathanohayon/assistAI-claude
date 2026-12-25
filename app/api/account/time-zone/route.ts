import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { accountChangedRefusal } from "@/lib/connectors/route-gate";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { displayTimeZone, parseTimeZoneSettingsBody } from "@/lib/display-timezone";
import { upcomingAgentBookings } from "@/lib/upcoming-bookings";

// The account's own time zone (users.time_zone): VOX accounts (F4) and, since
// 22/12 (decided by tamaraAlbert, PM), RECEPTION accounts, where it is also the
// zone of the bookings, the opening hours and the reminders. LEADS accounts:
// admin only (PATCH /api/admin/users/[userId]).
// The session's OWN row (no ?asUserId); writes ONLY that column.
//   GET                                → 200 { timeZone, effective }
//   GET ?bookings=1 (reception)        → the same + upcomingBookings:
//                                        number | null (lib/upcoming-bookings.ts;
//                                        a live Google read: asked for apart, so
//                                        the plain GET stays fast)
//   PATCH { timeZone: string | null }  → 200 { timeZone, effective }
//                                        (null = back to the site default)
//                                      | 400 { error: "invalid_time_zone" }
//                                        (an absent key too: nothing written)
//   both: 401 (no session) | 403 { error: "email_unverified" } (PATCH,
//   requireSession's verified gate) | 403 { error: "time_zone_not_editable" }
//   (a LEADS account; nothing written). PATCH: 409 { error: "account_changed" }
//   for a page opened with another account (x-tamara-account; no header = no check).
// `timeZone` = the stored value (null = none), `effective` = displayTimeZone()
// (the stored zone, else the site default: vox = Europe/Paris, reception =
// Asia/Jerusalem).
// Bookings already made keep their instant: nothing is moved in the calendar.
// No rate limit: no shared limiter on the account settings writes (the
// dashboard account PUT has none either); one indexed row write.

/** The sites whose accounts set their own zone. */
const EDITABLE = ["vox", "reception"] as const;
type Editable = (typeof EDITABLE)[number];
const isEditable = (site: string | null): site is Editable => EDITABLE.includes(site as Editable);

const NOT_EDITABLE = () => NextResponse.json({ error: "time_zone_not_editable" }, { status: 403 });

async function loadOwnRow(userId: string) {
  const [row] = await db.select({ site: users.site, timeZone: users.timeZone, googleRefreshToken: users.googleRefreshToken }).from(users).where(eq(users.id, userId)).limit(1);
  return row ?? null;
}

const view = (timeZone: string | null, site: Editable) => ({ timeZone, effective: displayTimeZone({ timeZone, site }) });

export async function GET(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const row = await loadOwnRow(guard.userId);
  if (!row) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isEditable(row.site)) return NOT_EDITABLE();
  const body = view(row.timeZone, row.site);
  if (row.site !== "reception" || req.nextUrl.searchParams.get("bookings") !== "1") return NextResponse.json(body);
  // Not connected to Google: no calendar, so nothing to check in it.
  return NextResponse.json({ ...body, upcomingBookings: row.googleRefreshToken ? await upcomingAgentBookings(guard.userId) : 0 });
}

export async function PATCH(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  // A page opened with another account: refused before anything is read (lib/connectors/expected-account.ts).
  const changed = accountChangedRefusal(req, guard.userId);
  if (changed) return changed;
  const row = await loadOwnRow(guard.userId);
  if (!row) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isEditable(row.site)) return NOT_EDITABLE();
  const parsed = parseTimeZoneSettingsBody(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  // The site in the WHERE as well: never a write on a row that changed site.
  const [u] = await db
    .update(users)
    .set({ timeZone: parsed.value })
    .where(and(eq(users.id, guard.userId), eq(users.site, row.site)))
    .returning({ timeZone: users.timeZone });
  if (!u) return NOT_EDITABLE();
  return NextResponse.json(view(u.timeZone, row.site));
}
