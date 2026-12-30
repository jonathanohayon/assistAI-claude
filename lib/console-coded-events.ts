// The coded WhatsApp / reminder events, OWNER view: the stored message is the
// event's code and `failure` a closed code (lib/whatsapp.ts WhatsAppFailure),
// so the owner's line is REBUILT from the catalogue in the viewer's language
// (messages/*.json ConsoleEvents, lib/console-theirs-events.ts ConsoleText):
// one sentence per event, with « : <reason> » when the failure is a known code,
// and without a reason otherwise. Metadata: the owner allow-list
// (lib/event-owner-metadata.ts: `failure` only). Admins keep the raw row.
//
// The AUDIT events (lib/events/audit-events.ts, VP 18/12): their stored message
// is the event's code; an owner reads the closed catalogue's sentence instead
// (AUDIT_LABELS), its parameters built ONLY from the allow-listed, validated
// keys (lib/event-owner-metadata.ts OWNER_AUDIT_SENTENCE_KEYS):
//   {plan}   the plan's display name (Plans.<key>.name, via OwnerFormat.planName);
//   {period} the lower-case monthly / annual word (ConsoleEvents.period_monthly / _annual);
//   {amount} Intl currency format in the viewer's locale (amount + currency);
//   {date}   Intl long date in the ACCOUNT's time zone (OwnerFormat.timeZone).
// A missing / invalid parameter: a single-parameter sentence falls back to its
// parameter-free form (`<event>_bare`); the money lines keep the parts present,
// comma-joined, and fall back to the bare form when none is.
// Unit-tested in scripts/tests/event-owner-metadata.test.ts and
// scripts/tests/audit-owner-labels.test.ts.

import { consoleTextFr, type ConsoleEventKey, type ConsoleText } from "@/lib/console-theirs-events";
import { OWNER_WHATSAPP_FAILURES, ownerEventMetadata, type OwnerWhatsAppFailure } from "@/lib/event-owner-metadata";
import { JERUSALEM_TZ } from "@/lib/tz";

export const CODED_EVENTS = [
  "appointment_reminder_sent",
  "appointment_reminder_failed",
  "whatsapp_failed_owner",
  "notify_failed",
  "whatsapp_failed_client",
  "owner_digest_failed",
  "whatsapp_undelivered_owner",
  "whatsapp_undelivered_client",
] as const satisfies readonly ConsoleEventKey[];
export type CodedEvent = (typeof CODED_EVENTS)[number];

/** failure code → its catalogue key (closed map). */
export const FAILURE_KEYS: Readonly<Record<OwnerWhatsAppFailure, ConsoleEventKey>> = {
  invalid_number: "failure_invalid_number",
  not_on_whatsapp: "failure_not_on_whatsapp",
  outside_window: "failure_outside_window",
  template_rejected: "failure_template_rejected",
  rate_limited: "failure_rate_limited",
  provider_error: "failure_provider_error",
};

const isFailureEvent = (event: string): event is CodedEvent => (CODED_EVENTS as readonly string[]).includes(event);
export const isCodedEvent = (event: string): boolean => isFailureEvent(event) || event === NO_COUNTRY_EVENT;

/** Its sentence carries a count, not a failure. */
export const NO_COUNTRY_EVENT = "reminders_no_country_code" satisfies ConsoleEventKey;

/** The owner's sentence for a coded event and a failure (unknown / absent → no reason). */
export function codedSentence(event: CodedEvent, failure: unknown, text: ConsoleText = consoleTextFr): string {
  const known = typeof failure === "string" && (OWNER_WHATSAPP_FAILURES as readonly string[]).includes(failure);
  const reason = known ? text("reason_suffix", { reason: text(FAILURE_KEYS[failure as OwnerWhatsAppFailure]) }) : "";
  return text(event, { reason });
}

// ── Audit events ──────────────────────────────────────────────────────

type AuditLabel =
  | { kind: "plain" }
  | { kind: "date"; date: string }
  | { kind: "plan"; plan: string }
  | { kind: "plan_date"; plan: string; date: string }
  | { kind: "money" };

/** Owner-visible (tenant-class) audit event → how its sentence is built. Admin-class audit names: none. */
export const AUDIT_LABELS = {
  subscription_checkout_started: { kind: "money" },
  subscription_paid: { kind: "money" },
  subscription_payment_failed: { kind: "plain" },
  subscription_payment_rejected: { kind: "plain" },
  renewal_reminder_sent: { kind: "date", date: "periodEnd" },
  expired_number_warning_sent: { kind: "date", date: "releaseAt" },
  signup_verified: { kind: "plain" },
  signup_google: { kind: "plain" },
  trial_paused: { kind: "plain" },
  trial_override_granted: { kind: "date", date: "trialEndsAt" },
  subscription_cancelled: { kind: "date", date: "paidUntil" },
  subscription_resumed: { kind: "plain" },
  subscription_expired: { kind: "date", date: "paidUntil" },
  subscription_downgrade_scheduled: { kind: "plan_date", plan: "to", date: "effectiveAt" },
  subscription_downgrade_applied: { kind: "plan", plan: "to" },
  subscription_schedule_cleared: { kind: "plain" },
  self_account_deleted: { kind: "plain" },
  provision_success: { kind: "plain" },
  connector_number_claimed: { kind: "plain" },
  connector_number_purchase_failed: { kind: "plain" },
  connector_number_released: { kind: "plain" },
  connector_number_released_trial_end: { kind: "plain" },
  trial_number_released: { kind: "plain" },
  connector_deleted: { kind: "plain" },
} as const satisfies Record<string, AuditLabel> & Partial<Record<ConsoleEventKey, AuditLabel>>;
export type AuditLabelEvent = keyof typeof AUDIT_LABELS;
export const isAuditLabelEvent = (event: string): event is AuditLabelEvent => Object.prototype.hasOwnProperty.call(AUDIT_LABELS, event);

/** How the viewer reads names, money and dates. The events route builds it; without one: fr, Asia/Jerusalem, no plan / period words (treated as missing). */
export interface OwnerFormat {
  /** "fr" | "en" | "he" (an Intl locale is derived). */
  locale: string;
  /** The account's IANA zone (lib/display-timezone-load.ts loadDisplayTimeZone). */
  timeZone: string;
  /** Plans.<key>.name in the viewer's language; undefined → missing. */
  planName?: (key: string) => string | undefined;
  /** ConsoleEvents.period_monthly / _annual (lower case, mid-sentence) in the viewer's language; undefined → missing. */
  periodWord?: (period: string) => string | undefined;
}
export const DEFAULT_OWNER_FORMAT: OwnerFormat = { locale: "fr", timeZone: JERUSALEM_TZ };
const intlLocale = (l: string) => (l === "he" ? "he-IL" : l === "en" ? "en-US" : "fr-FR");
/** The ", " joining the money line's parts (all three locales). */
export const DETAILS_SEPARATOR = ", ";

const nonEmpty = (v: string | undefined) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

export function formatOwnerDate(iso: unknown, f: OwnerFormat): string | undefined {
  if (typeof iso !== "string") return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat(intlLocale(f.locale), { dateStyle: "long", timeZone: f.timeZone }).format(d);
  } catch {
    return undefined;
  }
}
export function formatOwnerAmount(amount: unknown, currency: unknown, f: OwnerFormat): string | undefined {
  if (typeof amount !== "number" || !Number.isFinite(amount) || typeof currency !== "string") return undefined;
  try {
    return new Intl.NumberFormat(intlLocale(f.locale), { style: "currency", currency }).format(amount);
  } catch {
    return undefined;
  }
}
const planOf = (key: unknown, f: OwnerFormat) => (typeof key === "string" ? nonEmpty(f.planName?.(key)) : undefined);
const periodOf = (p: unknown, f: OwnerFormat) => (typeof p === "string" ? nonEmpty(f.periodWord?.(p)) : undefined);

/** The owner's sentence for an audit event, from its ALLOW-LISTED metadata only. */
export function auditSentence(event: AuditLabelEvent, m: Record<string, unknown>, text: ConsoleText = consoleTextFr, f: OwnerFormat = DEFAULT_OWNER_FORMAT): string {
  const label: AuditLabel = AUDIT_LABELS[event];
  const bare = `${event}_bare` as ConsoleEventKey;
  switch (label.kind) {
    case "plain":
      return text(event);
    case "date": {
      const date = formatOwnerDate(m[label.date], f);
      return date ? text(event, { date }) : text(bare);
    }
    case "plan": {
      const plan = planOf(m[label.plan], f);
      return plan ? text(event, { plan }) : text(bare);
    }
    case "plan_date": {
      const plan = planOf(m[label.plan], f);
      const date = formatOwnerDate(m[label.date], f);
      return plan && date ? text(event, { plan, date }) : text(bare);
    }
    case "money": {
      const parts = [planOf(m.plan, f), periodOf(m.period, f), formatOwnerAmount(m.amount, m.currency, f)].filter((x): x is string => !!x);
      return parts.length ? text(event, { details: parts.join(DETAILS_SEPARATOR) }) : text(bare);
    }
  }
}

/** The owner's view of a coded event row (WhatsApp / reminder or audit), or null when the row is not one. */
export function codedView(
  r: { event: string; metadata: unknown },
  text: ConsoleText = consoleTextFr,
  format: OwnerFormat = DEFAULT_OWNER_FORMAT,
): { message: string; metadata: Record<string, unknown> } | null {
  if (r.event === NO_COUNTRY_EVENT) {
    const metadata = ownerEventMetadata(r.event, r.metadata);
    // No count stored: the generic line, never "0" or a blank.
    return { message: metadata.count ? text(NO_COUNTRY_EVENT, { count: String(metadata.count) }) : text("generic"), metadata };
  }
  if (isFailureEvent(r.event)) {
    const metadata = ownerEventMetadata(r.event, r.metadata);
    return { message: codedSentence(r.event, metadata.failure, text), metadata };
  }
  if (isAuditLabelEvent(r.event)) {
    const metadata = ownerEventMetadata(r.event, r.metadata);
    return { message: auditSentence(r.event, metadata, text, format), metadata };
  }
  return null;
}
