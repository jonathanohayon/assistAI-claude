import { and, eq, isNotNull, lt, lte } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { runExpiredNumbers } from "@/lib/expired-numbers";
import { expiredNumbersDeps } from "@/lib/expired-numbers-deps";
import { runHealthChecks } from "@/lib/health-checks";
import { logEvent } from "@/lib/logger";
import { runMinutesAdminAlerts } from "@/lib/minutes-admin-alerts";
import { minutesAdminAlertDeps } from "@/lib/minutes-admin-alerts-deps";
import { isValidPlanKey } from "@/lib/plans";
import { runRenewalReminders } from "@/lib/renewal-reminder";
import { renewalReminderDeps } from "@/lib/renewal-reminder-deps";
import { runUsageWarnings } from "@/lib/usage-warnings";
import { usageWarningDeps } from "@/lib/usage-warnings-deps";
import { notTryAccount } from "@/lib/voice-try/predicate";

// Cron billing : gère le cycle de vie des abonnements payants (hors trial,
// qui reste dans /api/cron/trial-cleanup). Deux phases idempotentes par tick :
//
//   1) Downgrades programmés : pour chaque user dont scheduled_plan_at ≤ now,
//      applique le plan programmé (en fin de période payée) et nettoie les
//      champs scheduled_*. Pas de remboursement — l'user a gardé son plan
//      supérieur jusqu'à paidUntil.
//   2) Expiration : pour chaque user 'active' dont paidUntil < now et qui ne
//      peut PAS être renouvelé automatiquement (auto_renew=false, ou pas de
//      token, ou tokenisation désactivée), passe le compte en 'expired'.
//
//   (Le renouvellement auto par token HYP est Phase D — branché ici derrière
//    HYP_TOKENS_ENABLED quand le contrat token sera vérifié sur le masof.)
//
// Auth : INTERNAL_SECRET via header x-internal-secret. Fréquence : ~horaire.
// Also runs lib/health-checks (OpenAI key + error rate → admin alerts).
//
//   3) Usage warnings (P2, lib/usage-warnings.ts): 80% / 100% of a product's
//      included minutes, accounts WITH a products record only, once per
//      account × entry × threshold × period. Behind USAGE_WARNINGS_ENABLED,
//      OFF by default: off, nothing is read and the response is unchanged.
//
//   4) Renewal reminder (lib/renewal-reminder.ts): ONE email per account per
//      paid period, REMINDER_DAYS_BEFORE (3) days before paid_until, since
//      nothing renews by itself and Phase 2 expires the account. Behind
//      RENEWAL_REMINDER_EMAIL = on, OFF by default: off, nothing is read and
//      the response is unchanged. FAIL-OPEN: it runs after 1-3 and never
//      throws, so it never changes their work or the cron's status.
//
//   5) Minutes admin alert (lib/minutes-admin-alerts.ts): an alert to US
//      (alertAdmins) when a vox account, paid or trial, crosses 100 % / 200 %
//      of its included minutes, once per account × entry × period ×
//      threshold. ALWAYS on (USAGE_WARNINGS_ENABLED governs the customer's
//      e-mails only). Here, not on the call path: the same hourly pass and the
//      same period / usage as the customer warnings, and nothing a call waits
//      on. FAIL-OPEN: wrapped, it never changes 1-4 or the cron's status; the
//      response is unchanged (nothing added).
//
//   6) Numbers of expired accounts (lib/expired-numbers.ts): a warning, then
//      the release 30 days after the paid period. EXPIRED_NUMBERS_RELEASE
//      unset = DRY: reads, counts, one log line; no e-mail, no write, no
//      release. FAIL-OPEN, last, the response is unchanged.

export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const now = new Date();
  let downgraded = 0;
  let expired = 0;

  // ─── Phase 1 : appliquer les downgrades programmés ──────────────────────
  const toDowngrade = await db
    .select({
      id: users.id,
      email: users.email,
      subscriptionPlan: users.subscriptionPlan,
      scheduledPlan: users.scheduledPlan,
      scheduledPlanPeriod: users.scheduledPlanPeriod,
    })
    .from(users)
    .where(
      and(
        isNotNull(users.scheduledPlan),
        isNotNull(users.scheduledPlanAt),
        lte(users.scheduledPlanAt, now),
        // The vox try account (#669) has no subscription to change.
        notTryAccount(users.id),
      ),
    );

  for (const u of toDowngrade) {
    if (!isValidPlanKey(u.scheduledPlan)) {
      // Plan programmé invalide → on nettoie sans rien appliquer.
      await db
        .update(users)
        .set({ scheduledPlan: null, scheduledPlanPeriod: null, scheduledPlanAt: null })
        .where(eq(users.id, u.id));
      // Audit (VP 17/12): every lifecycle transition writes its event.
      await logEvent({
        source: "auth",
        event: "subscription_schedule_cleared",
        message: "subscription_schedule_cleared",
        userId: u.id,
        metadata: { cause: "invalid_plan" },
      });
      continue;
    }
    const period =
      u.scheduledPlanPeriod === "annual" ? "annual" : "monthly";
    await db
      .update(users)
      .set({
        subscriptionPlan: u.scheduledPlan,
        subscriptionPeriod: period,
        scheduledPlan: null,
        scheduledPlanPeriod: null,
        scheduledPlanAt: null,
      })
      .where(eq(users.id, u.id));
    downgraded++;
    await logEvent({
      source: "auth",
      event: "subscription_downgrade_applied",
      message: "subscription_downgrade_applied",
      userId: u.id,
      metadata: { from: u.subscriptionPlan, to: u.scheduledPlan, period },
    });
  }

  // ─── Phase 2 : expirer les abonnements non renouvelables ────────────────
  // Phase D ajoutera ici la branche "auto-renew via token" AVANT l'expiration.
  const toExpire = await db
    .select({ id: users.id, email: users.email, paidUntil: users.paidUntil })
    .from(users)
    .where(
      and(
        eq(users.subscriptionStatus, "active"),
        isNotNull(users.paidUntil),
        lt(users.paidUntil, now),
        // The vox try account (#669) is "active" without a paid period: never expired.
        notTryAccount(users.id),
      ),
    );

  for (const u of toExpire) {
    await db
      .update(users)
      .set({ subscriptionStatus: "expired" })
      .where(eq(users.id, u.id));
    expired++;
    await logEvent({
      source: "auth",
      event: "subscription_expired",
      message: "subscription_expired",
      userId: u.id,
      metadata: { paidUntil: u.paidUntil?.toISOString() ?? null },
    });
  }

  // Production health piggybacks on this hourly tick: OpenAI key validity
  // and error rate, each alerting the admins once per window.
  const health = await runHealthChecks();

  const warnings = await runUsageWarnings(usageWarningDeps());

  // ─── Phase 4 : renewal reminder (fail-open, never throws) ───────────────
  const renewal = await runRenewalReminders(renewalReminderDeps);

  // ─── Phase 5 : minutes admin alert (always on, fail-open) ───────────────
  try {
    await runMinutesAdminAlerts(minutesAdminAlertDeps());
  } catch (e) {
    console.error("[cron/billing] minutes admin alerts failed:", (e as Error)?.name ?? "Error");
  }

  // ─── Phase 6 : numbers of expired accounts (never throws) ───────────────
  await runExpiredNumbers(expiredNumbersDeps);

  return NextResponse.json({
    ok: true,
    downgraded,
    expired,
    health,
    ...(warnings.enabled ? { usageWarnings: warnings } : {}),
    ...(renewal.enabled ? { renewalReminders: renewal } : {}),
    tookMs: Date.now() - now.getTime(),
  });
}
