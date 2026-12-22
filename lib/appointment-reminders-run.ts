// One tenant's J-1 reminder run, used by /api/cron/appointment-reminders.
// Every side effect (calendar read, idempotence lookup, rate limit, WhatsApp
// send, insert, log) is injected, so the logic is unit-tested without Google,
// Twilio or a database (scripts/tests/appointment-reminders-cap.test.ts).
//
// Caps: at most REMINDERS_PER_TENANT_PER_DAY reminders per tenant and
// REMINDERS_GLOBAL_PER_DAY across tenants, via the shared limiter
// (lib/rate-limit-db.ts, bucket "appointment_reminders"). An event over the
// cap is neither sent nor recorded in appointment_reminders, so it is not
// treated as done. One counts-only `reminders_capped` event per tenant.
//
// Order: earliest appointment first. One reminder per destination number per
// day: a number with several events tomorrow gets ONE message listing all of
// their times (lib/reminders.ts reminderTextMany), every one of those events
// is recorded, and the cap counts that one send. A number already reminded
// on an earlier run is skipped for its other events (deduped, not recorded).
//
// A number with no country code on an account that isn't Israeli
// (lib/local-number-rule.ts): no reminder, not recorded, so a corrected
// appointment is reminded by a later run. One counts-only
// `reminders_no_country_code` event per run tells the owner.

import type { LocalNumberRule } from "@/lib/local-number-rule";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import {
  type ReminderLang,
  formatDateLabel,
  parseEventContact,
  reminderText,
  reminderTextMany,
  resolveReminderTemplateSid,
} from "@/lib/reminders";
import { JERUSALEM_TZ, zonedToday, zonedToUTCISO } from "@/lib/tz";
import { failureOf, type WhatsAppFailure } from "@/lib/whatsapp";
import { withCallUsLine } from "@/lib/whatsapp-call-line";

export const REMINDERS_RATE_BUCKET = "appointment_reminders";
export const REMINDERS_PER_TENANT_PER_DAY = 100;
export const REMINDERS_GLOBAL_PER_DAY = 2000;
// The cron runs once a day at about the same time. A full 24 h rolling window
// would still hold the tail of yesterday's run when today's run starts a few
// seconds "early", eating today's quota; 23 h keeps it to one run per window.
export const REMINDERS_CAP_WINDOW_MS = 23 * 60 * 60 * 1000;

export interface ReminderCalendarEvent {
  id?: string | null;
  summary?: string | null;
  description?: string | null;
  start?: { dateTime?: string | null } | null;
}

export interface ReminderSendResult {
  ok: boolean;
  sid?: string;
  /** Provider text: internal only, never stored (see `failure`). */
  error?: string;
  /** The closed failure code (lib/whatsapp.ts whatsAppFailureFrom). */
  failure?: WhatsAppFailure;
}

export interface ReminderLogEvent {
  source: "whatsapp" | "calendar";
  event: string;
  message: string;
  level?: "info" | "warn" | "error";
  userId: string;
  metadata?: Record<string, unknown>;
}

export interface ReminderDeps {
  /** Tomorrow's events (Google Calendar list, orderBy startTime). */
  listEvents(): Promise<ReminderCalendarEvent[]>;
  /** appointment_reminders rows already stored for these event ids. */
  alreadyReminded(eventIds: string[]): Promise<Array<{ eventId: string; clientPhone: string; status: string }>>;
  callNumber(): Promise<string | null>;
  /** How this account's "0…" client numbers are read. */
  localNumbers(): Promise<LocalNumberRule>;
  /** Read just before each send: false = another run may be working, send nothing more. */
  holdsPlace(): Promise<boolean>;
  /** One attempt against the shared limiter; ok = counted. */
  consume(): Promise<RateLimitResult>;
  send(opts: {
    to: string;
    body: string;
    templateSid: string | undefined;
    templateVariables: Record<string, string> | undefined;
  }): Promise<ReminderSendResult>;
  record(row: {
    eventId: string;
    status: "sent" | "failed";
    clientPhone: string;
    error: string;
    appointmentStart: Date | null;
  }): Promise<void>;
  log(ev: ReminderLogEvent): Promise<void>;
}

export interface TenantReminderCounts {
  events: number;
  sent: number;
  failed: number;
  skipped: number; // includes `capped`, `deduped` and `noCountry`
  capped: number; // events (of capped numbers) not sent
  deduped: number; // events of a number already reminded on an earlier run
  noCountry: number; // events whose number has no country code
  merged: number; // events folded into the same number's reminder (not skipped)
}

/**
 * The day a run at `now` reminds: tomorrow in the account's zone, and its
 * bounds in UTC. At 15:00 UTC every zone west of UTC+9 is on the same date, so
 * an account that changes zone there skips no day. From UTC+9 eastward the
 * local date is already the next one: moving there skips one day.
 */
export function reminderDay(now: Date, timeZone: string): { tomorrow: string; timeMin: string; timeMax: string } {
  const [y, m, d] = zonedToday(timeZone, now.getTime()).split("-").map(Number);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return {
    tomorrow,
    timeMin: zonedToUTCISO(tomorrow, "00:00:00", timeZone),
    timeMax: zonedToUTCISO(tomorrow, "23:59:59", timeZone),
  };
}

const startMs = (e: ReminderCalendarEvent) => {
  const t = Date.parse(e.start?.dateTime ?? "");
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};

/** This run lost its place (lib/appointment-reminders-state.ts): the whole run stops. */
export class ReminderPlaceLost extends Error {
  name = "ReminderPlaceLost";
}

export async function remindTenant(
  tenant: { id: string; primaryLanguage: string },
  tomorrow: string,
  deps: ReminderDeps,
  /** The account's zone (accountTimeZone): the hours the customer reads. */
  timeZone: string = JERUSALEM_TZ,
): Promise<TenantReminderCounts> {
  const timeFormat = new Intl.DateTimeFormat("fr-FR", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
  const formatTime = (iso: string) => timeFormat.format(new Date(iso));
  const counts: TenantReminderCounts = { events: 0, sent: 0, failed: 0, skipped: 0, capped: 0, deduped: 0, noCountry: 0, merged: 0 };

  const items = (await deps.listEvents())
    .filter((e) => e.id && e.start?.dateTime) // ignore all-day / no id
    // Earliest appointment first (Array.prototype.sort is stable: the
    // calendar's own startTime order is kept for equal starts).
    .sort((a, b) => startMs(a) - startMs(b));
  counts.events = items.length;

  // Idempotence: event ids already reminded for this tenant. Numbers that
  // already got a reminder for tomorrow are not reminded again.
  const ids = items.map((e) => e.id as string);
  const rows = ids.length ? await deps.alreadyReminded(ids) : [];
  const already = new Set(rows.map((r) => r.eventId));
  const remindedNumbers = new Set(rows.filter((r) => r.status === "sent" && r.clientPhone).map((r) => r.clientPhone));

  const lang = (["fr", "he", "en"].includes(tenant.primaryLanguage) ? tenant.primaryLanguage : "fr") as ReminderLang;
  const templateSid = resolveReminderTemplateSid(lang);
  // Tenant's aitamara number for the "call us" line (none → no line).
  const callNumber = await deps.callNumber();

  const localNumbers = await deps.localNumbers();
  /** Numbers not reminded for want of a country code: one reminder each. */
  const noCountry = new Set<string>();

  let cappedScope: "account" | "global" | null = null;

  // Group tomorrow's not-yet-reminded events by destination number, earliest
  // first (Map keeps insertion order, items are sorted by start).
  const groups = new Map<string, Array<{ eventId: string; name: string; center: string; startISO: string | null }>>();
  for (const ev of items) {
    const eventId = ev.id as string;
    if (already.has(eventId)) {
      counts.skipped++;
      continue;
    }
    const contact = parseEventContact({ summary: ev.summary, description: ev.description }, localNumbers);
    const { name, phone, center } = contact;
    if (contact.noCountry) {
      counts.skipped++;
      counts.noCountry++;
      noCountry.add(contact.written.replace(/\D/g, ""));
      continue;
    }
    if (!phone) {
      counts.skipped++;
      continue; // no usable phone → cannot remind
    }
    if (remindedNumbers.has(phone)) {
      counts.skipped++;
      counts.deduped++;
      continue; // this number already got a reminder for tomorrow (earlier run)
    }
    const g = groups.get(phone) ?? [];
    g.push({ eventId, name, center, startISO: ev.start?.dateTime ?? null });
    groups.set(phone, g);
  }

  for (const [phone, group] of groups) {
    if (cappedScope === null) {
      const rl = await deps.consume(); // one attempt per number, not per event
      if (!rl.ok) cappedScope = rl.scope;
    }
    if (cappedScope !== null) {
      counts.skipped += group.length;
      counts.capped += group.length;
      continue; // over the cap: not sent, not recorded
    }

    const first = group[0];
    const times = group.map((e) => (e.startISO ? formatTime(e.startISO) : ""));
    const time = group.length === 1 ? times[0] : times.join(", ");
    const dateLabel = formatDateLabel(tomorrow, lang);
    const text = withCallUsLine(
      group.length === 1
        ? reminderText(lang, { name: first.name, dateLabel, time, center: first.center })
        : reminderTextMany(lang, {
            name: first.name,
            dateLabel,
            slots: group.map((e, i) => ({ time: times[i], center: e.center })),
          }),
      lang,
      callNumber,
    );

    // A run that hung and wakes up late must not send beside the next one.
    if (!(await deps.holdsPlace())) throw new ReminderPlaceLost();
    const r = await deps.send({
      to: phone,
      body: text,
      templateSid,
      templateVariables: templateSid ? { "1": text } : undefined,
    });

    // Every event of the number is recorded, so a rerun sends nothing again.
    for (const e of group) {
      await deps.record({
        eventId: e.eventId,
        status: r.ok ? "sent" : "failed",
        clientPhone: phone,
        // The closed code, never the provider text (it can name the supplier).
        error: r.ok ? "" : failureOf(r),
        appointmentStart: e.startISO ? new Date(e.startISO) : null,
      });
    }
    const extraMeta = group.length > 1 ? { eventIds: group.map((e) => e.eventId) } : {};
    counts.merged += group.length - 1;

    if (r.ok) {
      counts.sent++;
      await deps.log({
        source: "whatsapp",
        event: "appointment_reminder_sent",
        // The event code: the console renders its own sentence (no number in the text).
        message: "appointment_reminder_sent",
        userId: tenant.id,
        metadata: { eventId: first.eventId, phone, sid: r.sid, ...extraMeta },
      });
    } else {
      counts.failed++;
      await deps.log({
        source: "whatsapp",
        event: "appointment_reminder_failed",
        // The event code + a closed `failure`: never the provider text.
        message: "appointment_reminder_failed",
        level: "warn",
        userId: tenant.id,
        metadata: { eventId: first.eventId, phone, failure: failureOf(r), ...extraMeta },
      });
    }
  }

  if (noCountry.size > 0) {
    // The count only: no number, name, event id or event text.
    await deps.log({
      source: "whatsapp",
      event: "reminders_no_country_code",
      message: "reminders_no_country_code",
      level: "warn",
      userId: tenant.id,
      metadata: { count: noCountry.size },
    });
  }

  if (cappedScope !== null) {
    // Counts only: no number, name, event id or event text.
    await deps.log({
      source: "whatsapp",
      event: "reminders_capped",
      message: `Appointment reminders capped (${cappedScope}): ${counts.sent + counts.failed} sent, ${counts.capped} skipped`,
      level: "warn",
      userId: tenant.id,
      metadata: { sent: counts.sent + counts.failed, skipped: counts.capped, scope: cappedScope },
    });
  }

  return counts;
}
