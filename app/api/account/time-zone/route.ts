import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { displayTimeZone, parseTimeZoneSettingsBody } from "@/lib/display-timezone";

// F4: the account's display time zone (users.time_zone), VOX accounts only.
// The session's OWN row (no ?asUserId); writes ONLY that column.
//   GET                                → 200 { timeZone, effective }
//   PATCH { timeZone: string | null }  → 200 { timeZone, effective }
//                                        (null = back to the site default)
//                                      | 400 { error: "invalid_time_zone" }
//                                        (an absent key too: nothing written)
//   both: 401 (no session) | 403 { error: "email_unverified" } (PATCH,
//   requireSession's verified gate) | 403 { error: "time_zone_not_editable" }
//   (a RECEPTION or LEADS account: there users.time_zone is the BOOKING zone,
//   admin-only since G2, PATCH /api/admin/users/[userId]; nothing written).
// `timeZone` = the stored value (null = none), `effective` = displayTimeZone()
// (the stored zone, else the account's site default: vox = Europe/Paris).
// No rate limit: no shared limiter on the account settings writes (the
// dashboard account PUT has none either); one indexed row write.

const NOT_EDITABLE = () => NextResponse.json({ error: "time_zone_not_editable" }, { status: 403 });

async function loadOwnRow(userId: string) {
  const [row] = await db.select({ site: users.site, timeZone: users.timeZone }).from(users).where(eq(users.id, userId)).limit(1);
  return row ?? null;
}

const view = (timeZone: string | null) => ({ timeZone, effective: displayTimeZone({ timeZone, site: "vox" }) });

export async function GET(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const row = await loadOwnRow(guard.userId);
  if (!row) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (row.site !== "vox") return NOT_EDITABLE();
  return NextResponse.json(view(row.timeZone));
}

export async function PATCH(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const row = await loadOwnRow(guard.userId);
  if (!row) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (row.site !== "vox") return NOT_EDITABLE();
  const parsed = parseTimeZoneSettingsBody(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  // site = 'vox' in the WHERE as well: never a write on another site's row.
  const [u] = await db
    .update(users)
    .set({ timeZone: parsed.value })
    .where(and(eq(users.id, guard.userId), eq(users.site, "vox")))
    .returning({ timeZone: users.timeZone });
  if (!u) return NOT_EDITABLE();
  return NextResponse.json(view(u.timeZone));
}
