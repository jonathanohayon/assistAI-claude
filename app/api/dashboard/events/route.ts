import { and, desc, eq, gt, SQL } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireAdmin, resolveTargetUserId } from "@/lib/api/auth-guards";
import { emailUnverifiedResponse } from "@/lib/api/verified-gate";
import { eventRowsForBrowser } from "@/lib/event-display";
import { eventsForViewer } from "@/lib/engine-visibility";
import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";

// GET /api/dashboard/events?since=<iso>&source=<csv>&level=<csv>&limit=200&asUserId=<uuid>
// Returns rows newer than `since` (exclusive) so the dashboard can poll
// efficiently — only fetching new logs each tick.
//
// Scoping :
//   - Par défaut : events.userId = session.user.id (tenant authentifié).
//   - Si `?asUserId=<uuid>` ET caller est admin → events du tenant cible.
export async function GET(req: NextRequest) {
  const scope = await resolveTargetUserId(req);
  if ("unauthorized" in scope) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if ("unverified" in scope) {
    return emailUnverifiedResponse();
  }
  if ("forbidden" in scope) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = req.nextUrl;
  const since = url.searchParams.get("since");
  const sourceCsv = url.searchParams.get("source") ?? "";
  const levelCsv = url.searchParams.get("level") ?? "";
  const limit = Math.min(
    Math.max(Number(url.searchParams.get("limit") ?? "200"), 1),
    500,
  );

  const conditions: SQL[] = [eq(events.userId, scope.userId)];
  if (since) {
    const ts = new Date(since);
    if (!Number.isNaN(ts.getTime())) {
      conditions.push(gt(events.createdAt, ts));
    }
  }

  const rows = await db
    .select()
    .from(events)
    .where(and(...conditions))
    .orderBy(desc(events.createdAt))
    .limit(limit);

  const sources = sourceCsv ? new Set(sourceCsv.split(",").filter(Boolean)) : null;
  const levels = levelCsv ? new Set(levelCsv.split(",").filter(Boolean)) : null;

  const filtered = rows
    .filter((r) => !sources || sources.has(r.source))
    .filter((r) => !levels || levels.has(r.level));

  // The engine / AI supplier of a call is admin-only (lib/engine-visibility).
  const viewerIsAdmin = (await requireAdmin()).ok;

  return NextResponse.json({
    // Server-side PII mask on every row, old and new, before the JSON leaves
    // (lib/event-display.ts): no caller number, email or `*Hash` reaches the
    // browser, even in devtools. Read-time only: stored rows are unchanged.
    events: eventRowsForBrowser(eventsForViewer(filtered, viewerIsAdmin)),
    serverTime: new Date().toISOString(),
  });
}
