// Developer console, TENANT view (W1 point 3): the "theirs" events. These
// report a fact about the CUSTOMER's own setup (their agent URL refused,
// their OAuth consent denied, their sheet missing…). The tenant keeps them,
// but only through an ALLOW-LIST per event: each listed field is validated
// (a known code, a number, an id), anything else is dropped. The message is
// REBUILT from those validated fields with today's wording, so a stored
// message can never carry free text to the tenant. The admin keeps the raw
// row (lib/engine-visibility.ts eventsForViewer). Import-free.
//
// Sources (main): lib/agent/session-config/inbound.ts (agent_webhook_unsafe,
// client_agent_no_secret, client_agent_unsafe); the worker's src/client-agent.ts
// (client_agent_unsafe_url), src/agent-webhook.ts (agent_webhook_unsafe_url)
// and agent.ts (webhook_agent_turn_failed); app/api/onboarding/google/callback
// (google_oauth_denied); app/api/dashboard/sync-now (manual_sync_failed);
// W2: the mixed Google events (GOOGLE_MIXED_EVENTS), "theirs" by `outcome` only.

type Meta = Record<string, unknown>;
type Row = { event: string; metadata: unknown; message?: string; userId?: unknown };

/** The web URL check's codes (lib/net/safe-url.ts UnsafeUrlCode). */
export const SAFE_URL_CODES = ["invalid_url", "not_https", "userinfo", "port", "blocked_host", "blocked_address", "dns_failed"] as const;
/** The worker URL check's reasons (worker src/net/safe-url.ts UnsafeReason). */
export const WORKER_UNSAFE_REASONS = ["invalid_url", "not_https", "credentials", "internal_hostname", "blocked_address", "dns_failure"] as const;
/**
 * OAuth authorization error codes: RFC 6749 §4.1.2.1 and OpenID Connect Core
 * §3.1.2.6. Anything else Google puts in `error` is shown as "other".
 */
export const OAUTH_ERROR_CODES = [
  "invalid_request",
  "unauthorized_client",
  "access_denied",
  "unsupported_response_type",
  "invalid_scope",
  "server_error",
  "temporarily_unavailable",
  "interaction_required",
  "login_required",
  "account_selection_required",
  "consent_required",
  "invalid_request_uri",
  "invalid_request_object",
  "request_not_supported",
  "request_uri_not_supported",
  "registration_not_supported",
] as const;
/** lib/sync-tenant.ts SyncTenantResult.reason. */
export const MANUAL_SYNC_REASONS = ["no_google_credentials", "no_sheet_id", "calendar_fetch_failed"] as const;
/** The worker's webhook turn failure classes (src/agent-webhook.ts WebhookResult.failure). */
export const WEBHOOK_FAILURES = ["timeout", "http", "shape", "network", "unsafe_url"] as const;

/**
 * The Google failure outcomes on the CUSTOMER's side (lib/google-failure.ts
 * GOOGLE_THEIRS_OUTCOMES, copied here: this module stays import-free; a test
 * pins the two lists equal). Any other outcome keeps the row "ours".
 */
export const GOOGLE_THEIRS_OUTCOMES = ["sheet_not_found", "calendar_not_found", "permission_denied"] as const;
/** The mixed Google events (W2 c): "theirs" only when `outcome` is one of GOOGLE_THEIRS_OUTCOMES. */
export const GOOGLE_MIXED_EVENTS = ["call_log_failed", "order_failed", "tenant_sync_errors", "appointment_reminders_tenant_failed", "tenant_sync_failed"] as const;

/** The value shown for anything outside a known list. */
export const OTHER = "other";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const known = (list: readonly string[], v: unknown): string => (typeof v === "string" && list.includes(v) ? v : OTHER);
const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 1e9 ? v : undefined);
const httpStatus = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v >= 100 && v <= 599 ? v : undefined);
const uuid = (v: unknown): string | undefined => (typeof v === "string" && UUID.test(v) ? v : undefined);
const defined = (o: Meta): Meta => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const meta = (r: Row): Meta => (r.metadata && typeof r.metadata === "object" ? (r.metadata as Meta) : {});
const forUser = (r: Row) => {
  const id = uuid(r.userId);
  return id ? ` pour ${id}` : "";
};

/**
 * Localized console lines (messages/*.json, namespace CONSOLE_EVENTS_NAMESPACE):
 * the events route passes a translator for the viewer's language; the default
 * is the French copy below (scripts/tests/safe-errors.test.ts pins it equal
 * to messages/fr.json).
 */
export const CONSOLE_EVENTS_NAMESPACE = "ConsoleEvents";
export type ConsoleEventKey =
  | "manual_sync"
  | "manual_sync_admin"
  | "calendar_selected"
  | "calendar_selected_admin"
  | "calendar_selected_unnamed"
  | "calendar_selected_unnamed_admin"
  | "trial_override_granted";
export type ConsoleText = (key: ConsoleEventKey, values?: { name?: string }) => string;
export const CONSOLE_EVENTS_FR: Record<ConsoleEventKey, string> = {
  manual_sync: "Synchronisation de l'agenda effectuée",
  manual_sync_admin: "Synchronisation de l'agenda effectuée par l'administration",
  calendar_selected: "Agenda sélectionné : {name}",
  calendar_selected_admin: "Agenda sélectionné : {name} par l'administration",
  // No clear, safe name: the sentence simply ends (VP).
  calendar_selected_unnamed: "Agenda sélectionné",
  calendar_selected_unnamed_admin: "Agenda sélectionné par l'administration",
  trial_override_granted: "Un nouvel essai a été accordé par l'administration",
};
export const consoleTextFr: ConsoleText = (key, values) => CONSOLE_EVENTS_FR[key].replace("{name}", values?.name ?? "");

/** `{ outcome }` when the row's outcome is the customer's side, else null (the row stays "ours"). */
const theirsOutcome = (m: Meta): Meta | null =>
  typeof m.outcome === "string" && (GOOGLE_THEIRS_OUTCOMES as readonly string[]).includes(m.outcome) ? { outcome: m.outcome } : null;
const userSuffix = (r: Row) => (uuid(r.userId) ? ` ${uuid(r.userId)}` : "");

/** A calendar shown by name only when stored in a safe, clear form: "primary" or a short plain id (never a uuid, never an address / hash). */
const CALENDAR_NAME = /^[A-Za-z0-9._-]{1,64}$/;
/** The calendar's name when stored in a clear, safe form; else undefined (the line then ends without one). */
function calendarName(m: Meta): string | undefined {
  const v = m.calendarId;
  if (typeof v === "string" && CALENDAR_NAME.test(v) && !UUID.test(v) && !/^[a-f0-9]{12,}$/i.test(v)) return v;
  return undefined;
}
/** The acting account differs from the row's account (an admin acting with ?asUserId). Only compared, never shown. */
const byOther = (actor: unknown, r: Row) => typeof actor === "string" && actor !== "" && actor !== r.userId;

type Spec = {
  /** The allow-listed, validated metadata; null = the row is "ours" after all. */
  pick: (m: Meta, r: Row) => Meta | null;
  /** Today's wording (or the localized line), rebuilt from the picked fields only. */
  message: (p: Meta, r: Row, text: ConsoleText) => string;
};

export const THEIRS_EVENTS: Record<string, Spec> = {
  agent_webhook_unsafe: {
    // via=env_override: OUR global env var was refused, not the customer's address → "ours".
    pick: (m) => (m.via === "env_override" ? null : { code: known(SAFE_URL_CODES, m.code) }),
    message: (p, r) => `Cerveau externe ignoré${forUser(r)} : adresse refusée (${p.code})`,
  },
  client_agent_no_secret: {
    pick: (m) => defined({ connectorId: uuid(m.connectorId) }),
    message: (p, r) => `Agent du client ignoré${forUser(r)} : ${p.connectorId ? "connecteur sans secret" : "activé sans secret"}`,
  },
  client_agent_unsafe: {
    pick: (m) => ({ code: known(SAFE_URL_CODES, m.code) }),
    message: (p, r) => `Agent du client ignoré${forUser(r)} : adresse refusée (${p.code})`,
  },
  client_agent_unsafe_url: {
    pick: (m) => ({ reason: known(WORKER_UNSAFE_REASONS, m.reason) }),
    message: (p) => `Client agent URL refused (${p.reason}); no request sent`,
  },
  agent_webhook_unsafe_url: {
    pick: (m) => ({ reason: known(WORKER_UNSAFE_REASONS, m.reason) }),
    message: (p) => `Agent webhook URL refused (${p.reason}); no request sent`,
  },
  google_oauth_denied: {
    // Was free text: `Google OAuth refusé : ${error}` with Google's raw parameter.
    pick: (m) => ({ error: known(OAUTH_ERROR_CODES, m.error) }),
    message: (p) => `Google OAuth refusé : ${p.error}`,
  },
  manual_sync_failed: {
    // errors[] (Google's raw text) and triggeredBy (an internal user id) dropped.
    pick: (m) =>
      defined({
        reason: known(MANUAL_SYNC_REASONS, m.reason),
        scanned: count(m.scanned),
        inserted: count(m.inserted),
        updated: count(m.updated),
        skipped: count(m.skipped),
        ok: typeof m.ok === "boolean" ? m.ok : undefined,
      }),
    message: (p, r) => `Sync manuel${uuid(r.userId) ? ` ${uuid(r.userId)}` : ""} échoué : ${p.reason}`,
  },
  // The admin's id was on the customer's row (triggeredBy / selectedBy / by):
  // the tenant sees the localized line, « … par l'administration » only when
  // the actor is another account, and NO identity field.
  manual_sync: {
    pick: (m) =>
      defined({
        scanned: count(m.scanned),
        inserted: count(m.inserted),
        updated: count(m.updated),
        skipped: count(m.skipped),
        ok: typeof m.ok === "boolean" ? m.ok : undefined,
      }),
    message: (_p, r, text) => text(byOther(meta(r).triggeredBy, r) ? "manual_sync_admin" : "manual_sync"),
  },
  calendar_selected: {
    // The calendar id is kept only in a safe clear form (see calendarName); a hashed one is dropped.
    pick: (m) => defined({ calendarId: calendarName(m) }),
    message: (p, r, text) => {
      const admin = byOther(meta(r).selectedBy, r);
      const name = typeof p.calendarId === "string" ? p.calendarId : undefined;
      if (!name) return text(admin ? "calendar_selected_unnamed_admin" : "calendar_selected_unnamed");
      return text(admin ? "calendar_selected_admin" : "calendar_selected", { name });
    },
  },
  trial_override_granted: {
    pick: (m) => defined({ trialEndsAt: typeof m.trialEndsAt === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(m.trialEndsAt) ? m.trialEndsAt : undefined }),
    message: (_p, _r, text) => text("trial_override_granted"),
  },
  // W2 c: the mixed Google events. `outcome` is classified at the source from
  // the googleapis error's status / reason code (lib/google-failure.ts); the
  // message is rebuilt with today's wording, the outcome in place of Google's text.
  call_log_failed: {
    pick: theirsOutcome,
    message: (p) => `Push Appels échoué : ${p.outcome}`,
  },
  order_failed: {
    pick: theirsOutcome,
    message: (p) => `Enregistrement commande échoué : ${p.outcome}`,
  },
  tenant_sync_errors: {
    pick: theirsOutcome,
    message: (p, r) => `Sync${userSuffix(r)} : erreur — ${p.outcome}`,
  },
  appointment_reminders_tenant_failed: {
    pick: theirsOutcome,
    message: (p, r) => `Rappels J-1 crash${forUser(r)} : ${p.outcome}`,
  },
  tenant_sync_failed: {
    pick: theirsOutcome,
    message: (p, r) => `Sync${userSuffix(r)} crashed : ${p.outcome}`,
  },
  // Warn, stays visible: the customer's endpoint failing (class, HTTP status, time).
  // It carries no agent name today (worker agent.ts:1027-1033), so none is listed.
  webhook_agent_turn_failed: {
    pick: (m, r) => {
      // elapsedMs: from the metadata, or the digits of today's message "(<failure>, <n>ms)".
      const fromMsg = /\((?:[a-z_]+), (\d{1,9})ms\)$/.exec(r.message ?? "")?.[1];
      return defined({
        failure: known(WEBHOOK_FAILURES, m.failure),
        status: httpStatus(m.status),
        elapsedMs: count(m.elapsedMs) ?? (fromMsg ? Number(fromMsg) : undefined),
      });
    },
    message: (p) => `Agent client injoignable ou hors contrat (${p.failure}${p.elapsedMs !== undefined ? `, ${p.elapsedMs}ms` : ""})`,
  },
};

/**
 * The tenant's view of a "theirs" row: { message, metadata } from the
 * allow-list, or null when the row is not "theirs" (or turns out "ours").
 */
export function theirsView(r: Row, text: ConsoleText = consoleTextFr): { message: string; metadata: Meta } | null {
  const spec = THEIRS_EVENTS[r.event];
  if (!spec) return null;
  const picked = spec.pick(meta(r), r);
  if (!picked) return null;
  return { message: spec.message(picked, r, text), metadata: picked };
}
