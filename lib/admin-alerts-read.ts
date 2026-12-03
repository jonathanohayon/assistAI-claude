// Read side of the admin alerts (lib/alerts.ts) — SERVER-ONLY.
//
// What is recorded: alertAdmins writes ONE app_events row per alert that went
// out (event "admin_alert_sent", source "web"):
//   message  = `Alerte admin « <subject> » → <n> destinataire(s)`
//   metadata = { key, severity, recipients, failed, whatsappRecipients,
//                whatsappFailed }  (counts only, never an address or a number)
// The alert BODY is not stored anywhere (neither the event nor the dedup
// ledger, which holds key → epoch ms only), so this read cannot return it.
// Alerts held back (quiet hours, dedup window) leave no row and are not listed.
//
// Fields returned, and why each is safe:
//   at        — events.created_at.
//   key       — metadata.key: a rule name, at most suffixed by an internal id
//               (user / order uuid). Masked again on read (maskPii).
//   subject   — parsed back from the message; the message was PII-masked at
//               storage (lib/event-pii.ts) and is masked again on read, for
//               rows written before that.
//   severity  — "critical" | "warning".
//   accountId — events.user_id when the row has one (a uuid), else omitted.
//   delivered — booleans derived from the counts: at least one email /
//               WhatsApp send succeeded. The counts are not returned.
// Never returned: metadata as a whole, recipients' addresses or numbers
// (never stored), the body (never stored).

import { sql } from "drizzle-orm";

import { events } from "@/lib/db/schema";
import { maskPii } from "@/lib/pii-mask";
import { queryRecentEvents } from "@/lib/recent-events";

export const ADMIN_ALERT_EVENT = "admin_alert_sent";
export const ALERTS_DEFAULT_LIMIT = 50;
export const ALERTS_MAX_LIMIT = 200;
export const ALERTS_MAX_KEY_PREFIX = 200;

export type AdminAlert = {
  at: string;
  key: string;
  subject: string;
  severity: "critical" | "warning";
  accountId?: string;
  delivered: { email: boolean; whatsapp: boolean };
};

type EventRow = {
  userId: string | null;
  message: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

const SUBJECT_RE = /^Alerte admin « ([\s\S]*) » → \d+ destinataire\(s\)$/;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** At least one of `sent` sends succeeded (`failed` of them did not). */
const anyDelivered = (sent: unknown, failed: unknown) => num(sent) > 0 && num(failed) < num(sent);

/** One stored admin_alert_sent row → the safe public shape. */
export function toAdminAlert(row: EventRow): AdminAlert {
  const m = row.metadata ?? {};
  const subject = SUBJECT_RE.exec(row.message)?.[1] ?? row.message;
  const alert: AdminAlert = {
    at: row.createdAt.toISOString(),
    key: maskPii(typeof m["key"] === "string" ? m["key"] : ""),
    subject: maskPii(subject),
    severity: m["severity"] === "warning" ? "warning" : "critical",
    delivered: {
      email: anyDelivered(m["recipients"], m["failed"]),
      whatsapp: anyDelivered(m["whatsappRecipients"], m["whatsappFailed"]),
    },
  };
  if (row.userId) alert.accountId = row.userId;
  return alert;
}

/** `limit` query value → 1..200, default 50 (absent or not a number). */
export function parseAlertsLimit(raw: string | null): number {
  if (raw === null || raw.trim() === "") return ALERTS_DEFAULT_LIMIT;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n)) return ALERTS_DEFAULT_LIMIT;
  return Math.min(Math.max(n, 1), ALERTS_MAX_LIMIT);
}

export async function listAdminAlerts(f: {
  since: Date | null;
  keyPrefix: string | null;
  limit: number;
}): Promise<AdminAlert[]> {
  const rows = await queryRecentEvents({
    since: f.since,
    names: [ADMIN_ALERT_EVENT],
    extra: f.keyPrefix ? [sql`starts_with(${events.metadata}->>'key', ${f.keyPrefix})`] : [],
    limit: f.limit,
  });
  return rows.map(toAdminAlert);
}
