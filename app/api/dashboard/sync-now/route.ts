import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { resolveScopeUserId } from "@/lib/admin-impersonate";
import { requireSession } from "@/lib/api/auth-guards";
import { recordSafeErrorDetail } from "@/lib/api/safe-error";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { syncTenantCalendarToSheet } from "@/lib/sync-tenant";
import { receptionOnlyRefusal } from "@/lib/api/site-guard";

// POST /api/dashboard/sync-now[?asUserId=<uuid>]
// Déclenche immédiatement un sync Calendar → Sheet Clients pour le user
// loggué (ou pour le tenant cible si admin avec asUserId). Compagnon du
// cron Railway 5min.
export async function POST(req: NextRequest) {
  // requireSession + resolveScopeUserId (et pas resolveTargetUserId) : on a
  // besoin de l'userId de session pour tracer `triggeredBy` dans le log.
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const scope = await resolveScopeUserId({
    sessionUserId: guard.userId,
    asUserId: req.nextUrl.searchParams.get("asUserId"),
  });
  if ("forbidden" in scope) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // Site guard (lib/api/site-guard.ts, reception-only): any other site's account → 404, before anything else.
  const siteRefusal = await receptionOnlyRefusal(scope.userId);
  if (siteRefusal) return siteRefusal;

  const [target] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.id, scope.userId))
    .limit(1);
  if (!target) {
    return NextResponse.json({ error: "user not found" }, { status: 404 });
  }

  const startedAt = Date.now();
  const r = await syncTenantCalendarToSheet(target.id);
  const elapsedMs = Date.now() - startedAt;

  const metadata = { ...r, triggeredBy: guard.userId } as Record<string, unknown>;
  if (r.ok) {
    await logEvent({
      source: "sync",
      event: "manual_sync",
      message: `Sync manuel ${target.id} : +${r.inserted}, ↻${r.updated} sur ${r.scanned} (${elapsedMs}ms)`,
      userId: target.id,
      metadata,
    });
  } else {
    await logEvent({
      source: "sync",
      event: "manual_sync_failed",
      message: `Sync manuel ${target.id} échoué : ${r.reason ?? "unknown"}`,
      level: "warn",
      userId: target.id,
      metadata,
    });
  }

  // W2: errors[] holds each step and its closed outcome: it stays in the admin's event
  // metadata and the admin-only detail event, never on the wire. The button
  // (calendar/sync-button.tsx) reads ok / reason (a fixed code) / the counts.
  if (r.errors.length > 0) {
    await recordSafeErrorDetail({ code: "calendar_unavailable", route: "dashboard/sync-now", error: r.errors.join(" | "), userId: target.id });
  }
  // The outcome stays in the events (the console reads it there), off the wire.
  const { errors, outcome: _outcome, ...counts } = r;
  void _outcome;
  return NextResponse.json({ ...counts, errorCount: errors.length, elapsedMs });
}
