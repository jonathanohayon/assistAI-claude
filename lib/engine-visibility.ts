// Which speech engine / AI supplier handled a call is ADMIN-ONLY (same rule as
// the engine picker). Monitoring builds its cards client-side from raw event
// metadata, so for a tenant the server must remove every supplier trace
// before sending: a UI-only gate would still leak it in the JSON.
// Unit-tested in scripts/tests/engine-visibility.test.ts.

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
  // The website scan's failures (lib/knowledge/learn.ts): metadata.detail is a
  // scrubbed provider excerpt that can still name the supplier or an env var
  // ("OpenAI scan: status=401 …", "OPENAI_API_KEY manquante…").
  "website_scan_failed",
  "website_scan_agent_failed",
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
export function eventsForViewer<E extends { event: string; metadata: unknown; message?: string }>(
  rows: E[],
  isAdmin: boolean,
  opts: { unavailableMessage?: string } = {},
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
    out.push({ ...r, metadata: stripEngineFromMetadata(r.metadata as Meta) });
  }
  return out;
}
