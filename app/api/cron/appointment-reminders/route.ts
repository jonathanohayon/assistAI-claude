import { tenantCallNumber } from "@/lib/tenant-call-number";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { accountTimeZone } from "@/lib/account-timezone";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { agentConfigs, appointmentReminders, users } from "@/lib/db/schema";
import { getTenantGoogleClients } from "@/lib/google";
import { classifyGoogleFailure } from "@/lib/google-failure";
import { loadLocalNumberRule } from "@/lib/local-number-rule-load";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import {
  REMINDERS_CAP_WINDOW_MS,
  REMINDERS_GLOBAL_PER_DAY,
  REMINDERS_PER_TENANT_PER_DAY,
  REMINDERS_RATE_BUCKET,
  reminderDay,
  remindTenant,
} from "@/lib/appointment-reminders-run";
import { sendWhatsApp } from "@/lib/whatsapp";
import { notTryAccount } from "@/lib/voice-try/predicate";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Cron J-1 : pour chaque tenant qui a activé le rappel ET connecté Google,
// lit les RDV de DEMAIN (fuseau du compte) dans son agenda et envoie un rappel
// WhatsApp au client. Idempotent via la table appointment_reminders
// (un seul rappel par (tenant, eventId)). Best-effort par tenant/RDV.
//
// Capped per tenant and globally per day (lib/appointment-reminders-run.ts).
//
// Auth : INTERNAL_SECRET. À hooker sur un cron Railway quotidien (~18h Israël,
// soit 15h/16h UTC selon DST).

export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const startedAt = Date.now();

  // Tenants ayant activé le rappel ET connecté Google.
  const tenants = await db
    .select({
      id: users.id,
      email: users.email,
      timeZone: users.timeZone,
      primaryLanguage: agentConfigs.primaryLanguage,
    })
    .from(agentConfigs)
    .innerJoin(users, eq(users.id, agentConfigs.userId))
    .where(
      and(
        eq(agentConfigs.reminderEnabled, true),
        isNotNull(users.googleRefreshToken),
        // Never the vox try account (#669).
        notTryAccount(users.id),
      ),
    );

  let totalSent = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  const results: Array<{
    userId: string;
    email: string;
    date?: string;
    events: number;
    sent: number;
    failed: number;
    skipped: number;
    capped?: number;
    reason?: string;
  }> = [];

  for (const t of tenants) {
    let events = 0;
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let capped = 0;
    let reason: string | undefined;
    let date: string | undefined;
    try {
      const g = await getTenantGoogleClients(t.id);
      if (!g) {
        results.push({ userId: t.id, email: t.email, events: 0, sent: 0, failed: 0, skipped: 0, reason: "no_google" });
        continue;
      }

      const timeZone = accountTimeZone({ id: t.id, timeZone: t.timeZone });
      const { tomorrow, timeMin, timeMax } = reminderDay(new Date(startedAt), timeZone);
      date = tomorrow;
      const counts = await remindTenant(t, tomorrow, {
        listEvents: async () =>
          (
            await g.calendar.events.list({
              calendarId: g.calendarId,
              timeMin,
              timeMax,
              singleEvents: true,
              orderBy: "startTime",
              maxResults: 250,
              timeZone,
            })
          ).data.items ?? [],
        alreadyReminded: (ids) =>
          db
            .select({
              eventId: appointmentReminders.eventId,
              clientPhone: appointmentReminders.clientPhone,
              status: appointmentReminders.status,
            })
            .from(appointmentReminders)
            .where(
              and(
                eq(appointmentReminders.userId, t.id),
                inArray(appointmentReminders.eventId, ids),
              ),
            ),
        callNumber: () => tenantCallNumber(t.id),
        localNumbers: () => loadLocalNumberRule(t.id, timeZone),
        consume: () =>
          consumeRateLimit({
            bucket: REMINDERS_RATE_BUCKET,
            accountId: t.id,
            windowMs: REMINDERS_CAP_WINDOW_MS,
            perAccount: REMINDERS_PER_TENANT_PER_DAY,
            global: REMINDERS_GLOBAL_PER_DAY,
          }),
        send: (opts) => sendWhatsApp(opts),
        record: async (row) => {
          await db
            .insert(appointmentReminders)
            .values({ userId: t.id, channel: "whatsapp", ...row })
            .onConflictDoNothing();
        },
        log: (ev) => logEvent(ev),
      }, timeZone);
      events = counts.events;
      sent = counts.sent;
      failed = counts.failed;
      skipped = counts.skipped;
      capped = counts.capped;
    } catch (e) {
      reason = e instanceof Error ? e.message.slice(0, 200) : "exception";
      await logEvent({
        source: "calendar",
        event: "appointment_reminders_tenant_failed",
        message: `Rappels J-1 crash pour ${t.id} : ${reason}`,
        level: "error",
        userId: t.id,
        // outcome (W2): classified from the status / reason code of the error (the
        // calendar read of the tenant), never its text.
        metadata: { error: reason, outcome: classifyGoogleFailure(e, "calendar") },
      });
    }

    totalSent += sent;
    totalFailed += failed;
    totalSkipped += skipped;
    results.push({
      userId: t.id,
      email: t.email,
      date,
      events,
      sent,
      failed,
      skipped,
      ...(capped ? { capped } : {}),
      reason,
    });
  }

  return NextResponse.json({
    ok: true,
    tenants: tenants.length,
    totalSent,
    totalFailed,
    totalSkipped,
    elapsedMs: Date.now() - startedAt,
    results,
  });
}
