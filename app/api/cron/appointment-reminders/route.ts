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
  ReminderPlaceLost,
  reminderDay,
  remindTenant,
} from "@/lib/appointment-reminders-run";
import { type RemindersState, remindersDue } from "@/lib/appointment-reminders-schedule";
import { RUN_BUDGET_MS, withRemindersRun } from "@/lib/appointment-reminders-state";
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
// When: lib/appointment-reminders-schedule.ts. Right for a daily call (15:00
// UTC) and for an hourly one: 17:00-20:59 where the account is, never at night.
// Two calls at once: the second one does nothing.
//
// Auth : INTERNAL_SECRET.

const LOG = "[cron:appointment-reminders]";

export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const now = new Date();
  // In the web service's logs, "start" then one of "done" / "failed"; "start"
  // alone = the process stopped half way. Counts only, nothing about a person.
  // "done" is written once the state is stored. The caller (curl, 120 s) may
  // have left by then: the run goes on without it.
  let body: Awaited<ReturnType<typeof run>> | "busy";
  try {
    body = await withRemindersRun(now, async (state, holdsPlace) => {
      console.log(`${LOG} start`);
      const days = { done: {}, told: {} };
      return { result: await run(now, state, days, holdsPlace), ...days };
    });
  } catch (e) {
    // The kind only: a database error's text holds the query's values.
    console.error(`${LOG} failed error=${e instanceof Error ? e.name : "unknown"} ms=${Date.now() - now.getTime()}`);
    return NextResponse.json({ ok: false, error: "run_failed" }, { status: 500 });
  }
  if (body === "busy") {
    console.log(`${LOG} busy: another run is still going`);
    return NextResponse.json({ ok: true, busy: true });
  }
  const { tenants, notDue, totalSent, totalFailed, totalSkipped, totalCapped, totalNoCountry, unfinished, elapsedMs } = body;
  console.log(
    `${LOG} done accounts=${tenants} due=${tenants - notDue} sent=${totalSent} failed=${totalFailed} skipped=${totalSkipped} capped=${totalCapped} noCountry=${totalNoCountry} unfinished=${unfinished} ms=${elapsedMs}`,
  );
  return NextResponse.json(body);
}

/** One run over every account that is due; `days` receives, per account, the day it is done with / its owner was told about. */
async function run(now: Date, state: RemindersState, days: Pick<RemindersState, "done" | "told">, holdsPlace: () => Promise<boolean>) {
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
  let totalCapped = 0;
  let totalNoCountry = 0;
  let unfinished = 0; // accounts: no Google access, an error (calendar, send, database), or no time left
  let notDue = 0;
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
    const timeZone = accountTimeZone({ id: t.id, timeZone: t.timeZone });
    if (!remindersDue({ now, timeZone, lastRun: state.lastRun, done: state.done[t.id] })) {
      notDue++;
      continue;
    }
    if (Date.now() - startedAt > RUN_BUDGET_MS) {
      unfinished++; // left to the next run
      continue;
    }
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
        unfinished++;
        results.push({ userId: t.id, email: t.email, events: 0, sent: 0, failed: 0, skipped: 0, reason: "no_google" });
        continue;
      }

      const { tomorrow, timeMin, timeMax } = reminderDay(now, timeZone);
      date = tomorrow;
      const counts = await remindTenant(t, tomorrow, {
        listEvents: async () =>
          (
            await g.calendar.events.list(
              {
                calendarId: g.calendarId,
                timeMin,
                timeMax,
                singleEvents: true,
                orderBy: "startTime",
                maxResults: 250,
                timeZone,
              },
              // A calendar that never answers must not hold every other account.
              { timeout: 30_000 },
            )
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
        holdsPlace,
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
        log: async (ev) => {
          if (ev.event === "reminders_no_country_code") {
            if (state.told[t.id] === tomorrow) return; // once per day, not at each hourly run
            days.told[t.id] = tomorrow;
          }
          await logEvent(ev);
        },
      }, timeZone);
      events = counts.events;
      sent = counts.sent;
      failed = counts.failed;
      skipped = counts.skipped;
      capped = counts.capped;
      totalNoCountry += counts.noCountry;
      // Not reached when the calendar can't be read: the next run tries again.
      // A number without its country: open until 20:59, for the owner's correction.
      if (counts.noCountry === 0) days.done[t.id] = tomorrow;
    } catch (e) {
      if (e instanceof ReminderPlaceLost) throw e; // the whole run stops
      unfinished++;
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
    totalCapped += capped;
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

  return {
    ok: true,
    tenants: tenants.length,
    notDue,
    totalSent,
    totalFailed,
    totalSkipped,
    totalCapped,
    totalNoCountry,
    unfinished,
    elapsedMs: Date.now() - startedAt,
    results,
  };
}
