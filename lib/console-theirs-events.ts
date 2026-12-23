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
export const CONSOLE_EVENTS_FR = {
  manual_sync: "Synchronisation de l'agenda effectuée",
  manual_sync_admin: "Synchronisation de l'agenda effectuée par l'administration",
  calendar_selected: "Agenda sélectionné : {name}",
  calendar_selected_admin: "Agenda sélectionné : {name} par l'administration",
  // No clear, safe name: the sentence simply ends (VP).
  calendar_selected_unnamed: "Agenda sélectionné",
  calendar_selected_unnamed_admin: "Agenda sélectionné par l'administration",
  generic: "Un événement a été enregistré.",
  appointment_reminder_sent: "Rappel de rendez-vous envoyé au client.",
  appointment_reminder_failed: "Le rappel de rendez-vous n'a pas pu être envoyé au client{reason}.",
  reminders_no_country_code: "Rappels non envoyés : {count}. Le numéro du client n'a pas d'indicatif de pays ou est mal écrit. Corrigez-le dans le rendez-vous (ex. +33 6…, sans le 0).",
  whatsapp_failed_owner: "Le résumé d'appel n'a pas pu vous être envoyé sur WhatsApp{reason}.",
  notify_failed: "La notification n'a pas pu vous être envoyée sur WhatsApp{reason}.",
  whatsapp_failed_client: "Le message WhatsApp au client n'a pas pu être envoyé{reason}.",
  owner_digest_failed: "Votre récapitulatif n'a pas pu vous être envoyé{reason}.",
  whatsapp_undelivered_owner: "Un message WhatsApp ne vous a pas été remis{reason}.",
  whatsapp_undelivered_client: "Un message WhatsApp n'a pas été remis au client{reason}.",
  reason_suffix: " : {reason}",
  failure_invalid_number: "numéro invalide",
  failure_not_on_whatsapp: "ce numéro n'utilise pas WhatsApp",
  failure_outside_window: "délai de réponse de 24 h de WhatsApp dépassé",
  failure_template_rejected: "modèle de message refusé",
  failure_rate_limited: "trop d'envois en peu de temps",
  failure_provider_error: "erreur du service d'envoi",
  // The audit events' owner sentences (VP 18/12, closed catalogue; lib/console-coded-events.ts):
  // `<event>` with its parameters, `<event>_bare` the parameter-free form.
  subscription_checkout_started: "Paiement lancé : {details}.",
  subscription_checkout_started_bare: "Paiement lancé.",
  subscription_paid: "Paiement reçu : {details}.",
  subscription_paid_bare: "Paiement reçu.",
  subscription_payment_failed: "Le paiement n'a pas abouti.",
  subscription_payment_rejected: "Le paiement n'a pas été accepté et n'a pas activé d'abonnement.",
  renewal_reminder_sent: "Rappel de renouvellement envoyé : votre période se termine le {date}.",
  renewal_reminder_sent_bare: "Rappel de renouvellement envoyé.",
  expired_number_warning_sent: "E-mail envoyé : sans paiement, vos numéros seront libérés le {date}.",
  expired_number_warning_sent_bare: "E-mail envoyé : sans paiement, vos numéros seront libérés.",
  signup_verified: "Adresse e-mail confirmée.",
  signup_google: "Compte créé avec Google.",
  trial_paused: "Votre essai a pris fin.",
  trial_override_granted: "Votre essai a été activé jusqu'au {date}.",
  trial_override_granted_bare: "Votre essai a été activé.",
  period_monthly: "mensuel",
  period_annual: "annuel",
  subscription_cancelled: "Abonnement résilié : il reste actif jusqu'au {date}.",
  subscription_cancelled_bare: "Abonnement résilié.",
  subscription_resumed: "Résiliation annulée.",
  subscription_expired: "Votre abonnement a expiré le {date}.",
  subscription_expired_bare: "Votre abonnement a expiré.",
  subscription_downgrade_scheduled: "Passage à {plan} prévu le {date}.",
  subscription_downgrade_scheduled_bare: "Changement de formule prévu.",
  subscription_downgrade_applied: "Votre formule est passée à {plan}.",
  subscription_downgrade_applied_bare: "Votre formule a changé.",
  subscription_schedule_cleared: "Le changement de formule prévu a été annulé.",
  self_account_deleted: "Compte supprimé.",
  provision_success: "Numéro attribué à votre assistant.",
  connector_number_claimed: "Numéro réservé pour votre agent.",
  connector_number_purchase_failed: "Le numéro n'a pas pu être attribué à votre agent.",
  connector_number_released: "Le numéro de votre agent a été libéré.",
  connector_number_released_trial_end: "Le numéro a été libéré à la fin de l'essai.",
  trial_number_released: "Le numéro a été libéré à la fin de l'essai.",
  connector_deleted: "Agent supprimé.",
} as const;
export type ConsoleEventKey = keyof typeof CONSOLE_EVENTS_FR;
export type ConsoleTextValues = { name?: string; reason?: string; date?: string; plan?: string; details?: string; count?: string };
export type ConsoleText = (key: ConsoleEventKey, values?: ConsoleTextValues) => string;
export const consoleTextFr: ConsoleText = (key, values) =>
  (CONSOLE_EVENTS_FR[key] as string).replace(/\{(name|reason|date|plan|details|count)\}/g, (_m, k: keyof ConsoleTextValues) => values?.[k] ?? "");

/**
 * call_metrics (W2, VP 09/12): the worker's per-call measures. The tenant
 * keeps ONLY the durations / response times below; the usage tokens, the USD
 * cost (OUR supplier cost: tokens × the provider's published rates, worker
 * src/pricing.ts), the pricing mode, the provider, the model, the engine, the
 * prompt-cache token counts, the infra topology, the transfer detail and the
 * numbers are dropped. Keys = worker agent.ts call_metrics (origin/main eb36f05).
 */
export const CALL_METRICS_STATS_KEYS = [
  "ttfaMs", // time to first audio, per response
  "responseDurationMs", // response durations
  "serverTranscriptionDelayMs", // transcription delays
  "serverEouDelayMs", // end-of-utterance delays
  "serverFirstAudioDelayMs", // response start → first audio
  "endOfUtteranceDelayMs", // legacy SDK end-of-utterance delays
  "transcriptionDelayMs", // legacy SDK transcription delays
  "wallclockTurnLatenciesMs", // turn latencies
] as const;
/** { count, mean, p50, p95, max } in ms: count = the number of turns / responses measured. */
const STATS_FIELDS = ["count", "mean", "p50", "p95", "max"] as const;
export const CALL_METRICS_SETUP_KEYS = ["connect", "sipWait", "configFetch", "sessionStart", "total"] as const;
export const CALL_METRICS_RAW_KEYS = ["rawTtftMs", "rawServerEouMs", "rawServerTransMs", "rawServerFirstAudioMs"] as const;
/** Every metadata key a tenant may receive on call_metrics. */
export const CALL_METRICS_TENANT_KEYS = [...CALL_METRICS_STATS_KEYS, "greetingMs", "setupMs", ...CALL_METRICS_RAW_KEYS] as const;

const ms = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 1e8 ? Math.round(v) : undefined);
const msOrNull = (v: unknown): number | null | undefined => (v === null ? null : ms(v));
function statsOf(v: unknown): Meta | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Meta;
  const out = defined(Object.fromEntries(STATS_FIELDS.map((k) => [k, k === "count" ? count(o[k]) : msOrNull(o[k])])));
  return Object.keys(out).length ? out : undefined;
}
function callMetricsPick(m: Meta): Meta {
  const out: Meta = {};
  for (const k of CALL_METRICS_STATS_KEYS) {
    const st = statsOf(m[k]);
    if (st) out[k] = st;
  }
  const greeting = ms(m.greetingMs);
  if (greeting !== undefined) out.greetingMs = greeting;
  if (m.setupMs && typeof m.setupMs === "object" && !Array.isArray(m.setupMs)) {
    const s = m.setupMs as Meta;
    const setup = defined(Object.fromEntries(CALL_METRICS_SETUP_KEYS.map((k) => [k, ms(s[k])])));
    if (Object.keys(setup).length) out.setupMs = setup;
  }
  for (const k of CALL_METRICS_RAW_KEYS) {
    const a = m[k];
    if (Array.isArray(a)) out[k] = a.slice(0, 500).map(ms).filter((x): x is number => x !== undefined);
  }
  return out;
}
const fmtMs = (v: unknown) => (typeof v === "number" ? `${v}ms` : "?");
const fmtS = (v: unknown) => (typeof v === "number" ? `${(v / 1000).toFixed(2)}s` : "?");
const statMean = (p: Meta, k: string) => (p[k] as Meta | undefined)?.mean;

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
  // Durations and response times only (see CALL_METRICS_TENANT_KEYS); the line
  // is rebuilt from them (the stored one names tokens and the USD cost).
  call_metrics: {
    pick: (m) => callMetricsPick(m),
    message: (p) => {
      const ttfa = (p.ttfaMs ?? {}) as Meta;
      const setup = (p.setupMs ?? {}) as Meta;
      return (
        `⏱️ TTFA: ${fmtMs(ttfa.mean)} mean · ${fmtMs(ttfa.p95)} p95 (${typeof ttfa.count === "number" ? ttfa.count : 0} resp) · ` +
        `Greeting: ${fmtS(p.greetingMs)} · Setup: ${fmtMs(setup.total)} · ` +
        `Trans: ${fmtMs(statMean(p, "serverTranscriptionDelayMs") ?? statMean(p, "transcriptionDelayMs"))} · ` +
        `EOU: ${fmtMs(statMean(p, "serverEouDelayMs") ?? statMean(p, "endOfUtteranceDelayMs"))} · ` +
        `FirstAudio: ${fmtMs(statMean(p, "serverFirstAudioDelayMs"))}`
      );
    },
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
