// Structured event logger. Persists to the events table for live display
// in /dashboard/logs. Best-effort: never throws — a logging failure must
// not crash the request that's being logged.
//
// Usage:
//   import { logEvent } from "@/lib/logger";
//   await logEvent({ source: "whatsapp", event: "send_failed", message: "...", level: "error", metadata: { error: msg } });
//
// Source taxonomy:
//   agent     — LiveKit voice worker
//   web       — Next.js API routes / dashboard
//   calendar  — Google Calendar tool calls
//   sheets    — Google Sheets tool calls
//   whatsapp  — WhatsApp dispatch (Meta or Twilio)
//   auth      — login/signup/logout
//   tenant    — multi-tenant resolution
//   summary   — call summarization (gpt-5.4-mini)
//   email     — owner recap emails (lib/owner-recap-email-send.ts)

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { databaseFault } from "@/lib/db/fault";
import { events, phoneNumbers } from "@/lib/db/schema";
import { accountlessViolation } from "@/lib/event-classes";
import { eventForStorage } from "@/lib/event-pii";
import { SCRUBBED_MESSAGE, scrubEventMetadata } from "@/lib/events/scrub";
import { recordLogFailure } from "@/lib/log-failures";

export type LogLevel = "info" | "warn" | "error";
export type LogSource =
  | "agent"
  | "web"
  | "calendar"
  | "sheets"
  | "whatsapp"
  | "auth"
  | "tenant"
  | "summary"
  | "latency"
  | "sync"
  | "email"
  // Admin actions on an account (e.g. persona_reset_neutral).
  | "admin";

export interface LogEvent {
  source: LogSource;
  event: string;
  message: string;
  level?: LogLevel;
  userId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * The account an event belongs to: `userId` if given, else metadata.origin.userId,
 * else the dialed number (toNumber / origin.calledNumber) → phone_numbers.
 * Best-effort: null when unknown, never throws on a lookup failure.
 */
export async function resolveEventUserId(
  ev: Pick<LogEvent, "userId" | "metadata">,
): Promise<string | null> {
  // Si pas d'userId fourni, on tente de le déduire de la metadata pour
  // éviter les events "orphelins" qui n'apparaissent dans aucun dashboard
  // tenant (cf. /api/dashboard/call-metrics qui filtre par user_id).
  // 2 stratégies :
  //   1. metadata.origin.userId (sessions web Phase 2, déjà set côté worker)
  //   2. metadata.toNumber → phone_numbers.user_id (chemin SIP Twilio)
  let resolvedUserId = ev.userId ?? null;
  if (!resolvedUserId && ev.metadata) {
    // Stratégie 1 : origin.userId pour les sessions web
    const origin = ev.metadata['origin'] as
      | { userId?: string; calledNumber?: string; kind?: string }
      | undefined;
    if (origin?.userId && typeof origin.userId === 'string') {
      resolvedUserId = origin.userId;
    }
    // Stratégie 2 : toNumber top-level OU origin.calledNumber (SIP)
    //   → phone_numbers lookup. Pour les events worker comme call_started,
    //   auto_hangup, realtime_server_error, le metadata a `origin.calledNumber`
    //   mais pas `toNumber` top-level. Sans cette branche, ces events
    //   arrivent avec user_id=NULL → invisibles dans le dashboard.
    if (!resolvedUserId) {
      const lookupNumber =
        (typeof ev.metadata['toNumber'] === 'string' &&
          (ev.metadata['toNumber'] as string).length > 0 &&
          (ev.metadata['toNumber'] as string)) ||
        (typeof origin?.calledNumber === 'string' &&
          origin.calledNumber.length > 0 &&
          origin.calledNumber) ||
        null;
      if (lookupNumber) {
        try {
          const [row] = await db
            .select({ userId: phoneNumbers.userId })
            .from(phoneNumbers)
            .where(eq(phoneNumbers.phoneNumber, lookupNumber))
            .limit(1);
          if (row?.userId) resolvedUserId = row.userId;
        } catch {
          // best-effort — on tombera sur null + log warn
        }
      }
    }
  }

  return resolvedUserId;
}

export async function logEvent(ev: LogEvent): Promise<void> {
  const resolvedUserId = await resolveEventUserId(ev);

  // A "tenant" event must reach its row with an account (lib/event-classes.ts
  // ACCOUNTLESS_EVENTS lists the few that legitimately have none): a row with
  // user_id NULL is reached by neither scrub (#706 at deletion, #708 orphans),
  // so caller data in it would stay forever.
  //   development / test : throws, nothing is written (the bug shows at once);
  //   anything else      : never throws (call path); the row is written
  //                        STRIPPED by the account-deletion scrub's own rule
  //                        (lib/events/scrub.ts: no message, ids / codes /
  //                        numbers only), and an admin-only event names the
  //                        offending event (its name only).
  const strip = accountlessViolation(ev.event, resolvedUserId);
  if (strip) {
    const env = process.env.NODE_ENV;
    if (env === "development" || env === "test") {
      throw new Error(`[logger] tenant event "${ev.event}" written with no account (pass userId, or list it in ACCOUNTLESS_EVENTS with its reason)`);
    }
    console.error(`[logger] tenant event "${ev.event}" written with no account`);
    await logEvent({
      source: ev.source,
      event: "tenant_event_without_account",
      message: `Tenant event written with no account: ${ev.event}`,
      level: "error",
      metadata: { originalEvent: ev.event },
    });
  }

  // No caller number or email address in clear (lib/event-pii.ts): the
  // tenant was resolved above from the raw values; what is stored and
  // mirrored is the scrubbed copy.
  const scrubbed = eventForStorage(ev);
  const stored = strip ? { message: SCRUBBED_MESSAGE, metadata: scrubEventMetadata(scrubbed.metadata) } : scrubbed;

  try {
    await db.insert(events).values({
      level: ev.level ?? "info",
      source: ev.source,
      event: ev.event,
      message: stored.message,
      userId: resolvedUserId,
      metadata: stored.metadata,
    });
  } catch (e) {
    // Never bubble — logging must never break a request.
    // The event's name and the database's code.
    console.error(`[logger] failed: ${ev.event} (${databaseFault(e).code})`);
    // Counted by event name only; the monitor cron warns the admins
    // (lib/log-failure-monitor.ts). recordLogFailure never throws.
    recordLogFailure(ev.event);
  }

  // Mirror to stdout so Railway/PM2 logs still capture it for forensics.
  const tag = `[${ev.source}:${ev.event}]`;
  if (ev.level === "error") {
    console.error(tag, stored.message, stored.metadata);
  } else if (ev.level === "warn") {
    console.warn(tag, stored.message, stored.metadata);
  } else {
    console.log(tag, stored.message, stored.metadata);
  }
}
