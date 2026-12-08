// Which speech engine / AI supplier handled a call is ADMIN-ONLY (same rule as
// the engine picker). Monitoring builds its cards client-side from raw event
// metadata, so for a tenant the server must remove every supplier trace
// before sending: a UI-only gate would still leak it in the JSON.
// Unit-tested in scripts/tests/engine-visibility.test.ts.

import { theirsView } from "@/lib/console-theirs-events";
import { CONSOLE_INTERNAL_FR } from "@/lib/safe-error-codes";

/** Events whose name or message reveals the engine or supplier. */
export const ADMIN_ONLY_EVENTS = new Set([
  "realtime_provider", // "Realtime provider: xai"
  "realtime_provider_refused", // "Realtime provider xai refused: status 429…" + metadata.provider
  "realtime_provider_fallback", // "…xai refused… retries once on openai" + metadata { from, to }
  "realtime_provider_fallback_failed", // "The fallback from xai to openai…" + metadata { from, to }
  "provider_refusal_message_played", // "Provider xai refused: …" + metadata.provider
  "provider_key_missing",
  "provider_language_warning",
  "config_loaded", // "Config chargée : <model> / <voice>"
  "openai_usage",
  "realtime_fatal_error", // "OpenAI Realtime fatal…", "Gemini Live fatal…"
  "realtime_server_warning",
  "realtime_server_error",
  "realtime_zombie_detected",
  "realtime_session_shutdown",
  "gemini_silent_gen",
  "infra_region_probe", // names OpenAI Realtime
  // The scrubbed raw detail behind a fixed wire code (lib/api/safe-error.ts
  // SAFE_ERROR_DETAIL_EVENT): supplier text, env names, SQL. Admin-only.
  "safe_error_detail",
]);

/** Event-name families that name the supplier by construction: any event
 *  starting with one of these is admin-only, even one not listed above
 *  (a new worker event must not leak before someone remembers this list). */
export const ADMIN_ONLY_EVENT_PREFIXES = [
  "realtime_provider_",
  "provider_refusal_",
  // A stored voice served as today's (lib/voice/fallback-event.ts): ops only.
  "voice_contract_",
  // The admin style switch's audit (voice_style_opened_changed,
  // lib/voice/style-opened.ts) names the engines and who flipped them.
  "voice_style_",
] as const;

/** True when a tenant must never receive this event. */
export function isAdminOnlyEvent(name: string): boolean {
  return ADMIN_ONLY_EVENTS.has(name) || ADMIN_ONLY_EVENT_PREFIXES.some((p) => name.startsWith(p));
}

/** The call ended on the refusal message: a tenant sees this ONE neutral,
 *  supplier-free line in its place (a successful fallback shows nothing). */
export const REFUSAL_PLAYED_EVENT = "provider_refusal_message_played";
export const TENANT_UNAVAILABLE_EVENT = "assistant_unavailable";
/** Default (fr) text; the events route passes the viewer's language. */
export const TENANT_UNAVAILABLE_MESSAGE_FR = "L'assistant vocal a été momentanément indisponible.";

/**
 * Developer console, tenant view (W1). Three kinds of rows:
 *   - "theirs" (lib/console-theirs-events.ts THEIRS_EVENTS): a fact about the
 *     customer's own setup. The tenant sees an ALLOW-LIST of validated fields
 *     and a message rebuilt from them (theirsView). agent_webhook_unsafe with
 *     via=env_override is "ours" (our env var).
 *   - "ours" error events: any OTHER row with level "error", plus the warn
 *     events below (their message / metadata carry upstream or exception
 *     text) and a failed call transfer (call_transfer at warn). The tenant
 *     sees ONE fixed sentence and no metadata.
 *   - everything else: unchanged (engine fields stripped).
 * The admin viewer (also of a tenant, ?asUserId) keeps every raw row.
 */
export const CONSOLE_RAW_DETAIL_WARN_EVENTS = new Set([
  "welcome_email_failed", // res.error (the e-mail supplier's text)
  "tenant_sync_errors", // errors[0] in the message (Google text)
  "loyalty_sync_failed", // reason = an exception / Google text (cron sync-tenants)
  "greeting_prerender_failed", // the worker's e.message (agent.ts:1612)
]);
/** The worker's transfer event (agent.ts:1443): a failure is level warn, `Call transfer failed: ${r.error}`. */
export const CALL_TRANSFER_EVENT = "call_transfer";

export function isConsoleErrorEvent(r: { level?: unknown; event: string; metadata?: unknown; message?: string; userId?: unknown }): boolean {
  if (theirsView({ event: r.event, metadata: r.metadata, message: r.message, userId: r.userId })) return false;
  if (r.event === CALL_TRANSFER_EVENT) return r.level === "warn" || r.level === "error";
  return r.level === "error" || CONSOLE_RAW_DETAIL_WARN_EVENTS.has(r.event);
}

/** Default (fr) console sentence; the events route passes the viewer's language. */
export const TENANT_CONSOLE_INTERNAL_FR = CONSOLE_INTERNAL_FR;

type Meta = Record<string, unknown> | null | undefined;

/** Metadata with engine, model and supplier topology removed. */
export function stripEngineFromMetadata(metadata: Meta): Meta {
  if (!metadata || typeof metadata !== "object") return metadata;
  const { engine: _e, model: _m, topology: _t, ...rest } = metadata as Record<string, unknown>;
  void _e;
  void _m;
  void _t;
  const usage = rest.usage;
  if (usage && typeof usage === "object") {
    const { model: _um, provider: _up, ...u } = usage as Record<string, unknown>;
    void _um;
    void _up;
    rest.usage = u;
  }
  return rest;
}

/** The events list as a tenant may see it (admins see everything). A
 *  `provider_refusal_message_played` row becomes one neutral
 *  `assistant_unavailable` row (same id / time / level, empty metadata). */
export function eventsForViewer<E extends { event: string; metadata: unknown; message?: string; level?: unknown }>(
  rows: E[],
  isAdmin: boolean,
  opts: { unavailableMessage?: string; internalErrorMessage?: string } = {},
): E[] {
  if (isAdmin) return rows;
  const out: E[] = [];
  for (const r of rows) {
    if (r.event === REFUSAL_PLAYED_EVENT) {
      out.push({
        ...r,
        event: TENANT_UNAVAILABLE_EVENT,
        message: opts.unavailableMessage || TENANT_UNAVAILABLE_MESSAGE_FR,
        metadata: {},
      });
      continue;
    }
    if (isAdminOnlyEvent(r.event)) continue;
    const theirs = theirsView(r as { event: string; metadata: unknown; message?: string; userId?: unknown });
    if (theirs) {
      out.push({ ...r, message: theirs.message, metadata: theirs.metadata });
      continue;
    }
    if (isConsoleErrorEvent(r)) {
      out.push({ ...r, message: opts.internalErrorMessage || TENANT_CONSOLE_INTERNAL_FR, metadata: {} });
      continue;
    }
    out.push({ ...r, metadata: stripEngineFromMetadata(r.metadata as Meta) });
  }
  return out;
}
