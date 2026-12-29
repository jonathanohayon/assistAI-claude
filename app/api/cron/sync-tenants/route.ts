import { and, isNotNull } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { classifyGoogleFailure } from "@/lib/google-failure";
import { logEvent } from "@/lib/logger";
import { syncTenantCalendarToSheet } from "@/lib/sync-tenant";
import { syncClientVisits } from "@/lib/loyalty-sync";
import { notTryAccount } from "@/lib/voice-try/predicate";

// Cron endpoint : itère TOUS les tenants avec Google connecté et déclenche
// le sync Calendar → Sheet (Clients) pour chacun. Best-effort par tenant :
// si un tenant échoue, on log + on continue avec les suivants. Aucun
// échec local ne bloque les autres.
//
// Auth : INTERNAL_SECRET (gated). À hook sur un cron Railway externe
// (every 5min recommandé), OU appelable manuellement depuis le dashboard
// pour un sync immédiat.
//
// La règle « chaque tenant doit avoir la même fonctionnalité » est tenue
// par le fait que la query select TOUS les users avec googleRefreshToken
// non-null — pas de whitelist par email/role, tout salon configuré y a droit.

export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const startedAt = Date.now();
  const allTenants = await db
    .select({ id: users.id })
    .from(users)
    // Never the vox try account (#669).
    .where(and(isNotNull(users.googleRefreshToken), notTryAccount(users.id)));

  // Counts only: the caller prints this answer in its own logs. Which account
  // failed, and why, is in the events below.
  const counts = { totalScanned: 0, totalInserted: 0, totalUpdated: 0, totalSkipped: 0, totalErrors: 0 };
  /** Accounts not copied: Google not connected any more, no sheet, anything else. */
  const notSynced = { noGoogle: 0, noSheet: 0, failed: 0 };
  const loyalty = { synced: 0, noGoogle: 0, failed: 0, upserted: 0, cancelled: 0 };

  for (const t of allTenants) {
    const t0 = Date.now();
    try {
      const r = await syncTenantCalendarToSheet(t.id);
      const elapsedMs = Date.now() - t0;
      counts.totalScanned += r.scanned;
      counts.totalInserted += r.inserted;
      counts.totalUpdated += r.updated;
      counts.totalSkipped += r.skipped;
      counts.totalErrors += r.errors.length;
      if (!r.ok) notSynced[r.reason === "no_google_credentials" ? "noGoogle" : r.reason === "no_sheet_id" ? "noSheet" : "failed"]++;
      if (r.ok && (r.inserted > 0 || r.updated > 0)) {
        await logEvent({
          source: "sync",
          event: "tenant_synced",
          message: `Sync ${t.id} : +${r.inserted} ajoutés, ↻${r.updated} màj sur ${r.scanned} events (${elapsedMs}ms)`,
          userId: t.id,
          metadata: { ...r } as Record<string, unknown>,
        });
      }
      if (r.errors.length > 0) {
        await logEvent({
          source: "sync",
          event: "tenant_sync_errors",
          message: `Sync ${t.id} : ${r.errors.length} erreur(s) — ${r.errors[0]?.slice(0, 100)}`,
          level: "warn",
          userId: t.id,
          // outcome (W2): the class of the first failure, the only field the tenant console shows.
          metadata: { errors: r.errors, reason: r.reason, ...(r.outcome ? { outcome: r.outcome } : {}) },
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "sync failed";
      notSynced.failed++;
      counts.totalErrors++;
      await logEvent({
        source: "sync",
        event: "tenant_sync_failed",
        message: `Sync ${t.id} crashed : ${msg.slice(0, 200)}`,
        level: "error",
        userId: t.id,
        // outcome (W2): classified from the status / reason code of the error, never its text.
        metadata: { error: msg, outcome: classifyGoogleFailure(e, "sheet") },
      });
    }

    // Loyalty: Calendar → client_visits (independent of the Sheet; a tenant
    // without a sheet still gets visit counts). Never breaks the loop.
    try {
      const v = await syncClientVisits(t.id);
      if (v.ok) loyalty.synced++;
      else if (v.reason === "no_google_credentials") loyalty.noGoogle++;
      else loyalty.failed++;
      loyalty.upserted += v.upserted;
      loyalty.cancelled += v.cancelled;
      if (v.mode === "backfill" && v.ok) {
        await logEvent({
          source: "sync",
          event: "loyalty_backfill_done",
          message: `Loyalty backfill ${t.id}: ${v.upserted} bookings from ${v.scanned} events`,
          userId: t.id,
          metadata: { ...v } as Record<string, unknown>,
        });
      } else if (!v.ok && v.reason !== "no_google_credentials") {
        await logEvent({
          source: "sync",
          event: "loyalty_sync_failed",
          message: `Loyalty sync ${t.id}: ${v.reason?.slice(0, 160)}`,
          level: "warn",
          userId: t.id,
          metadata: { ...v } as Record<string, unknown>,
        });
      }
    } catch (e) {
      loyalty.failed++;
      const reason = e instanceof Error ? e.name : "exception"; // the class only, never the text
      await logEvent({
        source: "sync",
        event: "loyalty_sync_failed",
        message: `Loyalty sync ${t.id}: ${reason}`,
        level: "warn",
        userId: t.id,
        metadata: { ok: false, reason },
      });
    }
  }

  const elapsedMs = Date.now() - startedAt;
  return NextResponse.json({
    ok: true,
    tenantsTotal: allTenants.length,
    ...counts,
    notSynced,
    loyalty,
    elapsedMs,
  });
}
