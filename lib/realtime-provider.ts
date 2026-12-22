// Speech-to-speech engine per tenant (agent_configs.realtime_provider).
// ADMIN-ONLY: set through PUT /api/admin/configs/:userId (or an admin's own
// /api/dashboard/config), never shown to or writable by tenants. NULL = OpenAI.
// Kept apart from lib/realtime.ts `Provider`, which is the browser
// WebRTC/WS transport for the landing demo and LiveTest.

export const REALTIME_PROVIDERS = ["openai", "gemini", "xai"] as const;
export type RealtimeProvider = (typeof REALTIME_PROVIDERS)[number];
/**
 * Model each engine runs on the phone (the worker's defaults), for display.
 * Gemini / Grok: the worker's env models. OpenAI: NOT a call default any more
 * (2026-12-08): a call on OpenAI's default runs the supplier's latest offered
 * model (tamara-voice resolveOpenaiModel, server-side through
 * lib/openai-latest-model.ts), and the voice samples render on that same
 * read model (lib/voice/sample-model.ts). This entry is the legacy id, kept
 * for display; nothing renders or asks the language table on it.
 */
export const REALTIME_PROVIDER_MODEL: Record<RealtimeProvider, string> = {
  openai: "gpt-realtime-2",
  // https://aistudio.google.com/docs/models/gemini-4-live (voice v2, item 7:
  // « Gemini 4 Live replaces both Gemini 3.8 Live and Gemini 3.8 Live Extended
  // Thinking »; = tamara-voice DEFAULT_GEMINI_LIVE_MODEL, the worker's default).
  gemini: "gemini-4-live",
  // https://docs.x.ai/developers/model-capabilities/audio/voice-agent
  // (grok-voice-latest is an alias of grok-voice-3.0)
  xai: "grok-voice-3.0",
};

/**
 * The admin-only stored value for OpenAI GPT-Live (#671). NOT a
 * RealtimeProvider: the voice layer never sees it (effectiveRealtimeProvider
 * reads it as "openai"); only the call path serves it (lib/gpt-live.ts).
 * A literal here: this file is browser-safe and never imports the catalogue.
 */
export const GPT_LIVE_STORED = "openai_live" as const;
export type StoredRealtimeProvider = RealtimeProvider | typeof GPT_LIVE_STORED;

export type ProviderParse =
  | { ok: true; value: StoredRealtimeProvider | null }
  | { ok: false; error: string };

/**
 * Validates an admin write. "openai" and null both store NULL (the default),
 * so switching back leaves no trace. Anything else is refused.
 */
export function parseRealtimeProvider(raw: unknown): ProviderParse {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "realtimeProvider must be a string" };
  const v = raw.trim().toLowerCase();
  if (v === "openai") return { ok: true, value: null };
  if ((REALTIME_PROVIDERS as readonly string[]).includes(v)) {
    return { ok: true, value: v as RealtimeProvider };
  }
  // GPT-Live: the account's own admin setting (the callers are admin writes; a tenant's is dropped first).
  if (v === GPT_LIVE_STORED) return { ok: true, value: GPT_LIVE_STORED };
  return {
    ok: false,
    error: `Unknown realtimeProvider: ${raw} (expected ${[...REALTIME_PROVIDERS, GPT_LIVE_STORED].join(", ")})`,
  };
}

/** The value the worker receives: NULL / unknown -> "openai". */
export function effectiveRealtimeProvider(stored: string | null | undefined): RealtimeProvider {
  return stored === "gemini" || stored === "xai" ? stored : "openai";
}

/** Tenant-facing config: the admin-only fields removed. */
export function withoutAdminOnlyFields<T extends Record<string, unknown>>(
  config: T,
): Omit<T, "realtimeProvider" | "voiceProfile" | "temperature"> {
  const { realtimeProvider: _rp, voiceProfile: _vp, temperature: _t, ...rest } = config;
  void _rp;
  void _vp;
  void _t;
  return rest;
}

/**
 * The realtimeProvider part of a /api/dashboard/config write. That route is
 * the tenant's own form, which may post the whole form JSON: for a tenant the
 * field is ignored silently (no error, nothing written), even if crafted by
 * hand; an admin on their own dashboard may set it.
 */
export function adminOnlyProviderUpdate(
  body: Record<string, unknown>,
  isAdmin: boolean,
): { update: { realtimeProvider?: StoredRealtimeProvider | null } } | { error: string } {
  if (!isAdmin || !("realtimeProvider" in body)) return { update: {} };
  const rp = parseRealtimeProvider(body.realtimeProvider);
  return rp.ok ? { update: { realtimeProvider: rp.value } } : { error: rp.error };
}

/**
 * The admin picker's entries, as the (realtimeProvider, model) pair each one
 * writes. "openai-default" = OpenAI's default (`model: null`, stored as the
 * column default marker): the call runs the supplier's latest offered model
 * (lib/openai-latest-model.ts). No entry names the marker id itself
 * (gpt-realtime-2): a choice that silently runs another model is the
 * anti-goal (VP 2026-12-08). "openai-2.1" PINS gpt-realtime-2.1. `model:
 * undefined` = leave the tenant's OpenAI model untouched (it is unused while
 * another engine is selected, and comes back if the admin switches back).
 * `status`: default / available / experimental (the admin picker's wording;
 * the public engine line follows the offered pairs: components/vox/engines.ts).
 */
export const ADMIN_ENGINE_OPTIONS = [
  { id: "openai-default", label: "OpenAI (latest model, default)", realtimeProvider: null, model: null, status: "default" },
  { id: "openai-2.1", label: "OpenAI gpt-realtime-2.1", realtimeProvider: null, model: "gpt-realtime-2.1", status: "available" },
  { id: "gemini", label: "Gemini 3.8 Live (experimental)", realtimeProvider: "gemini", model: undefined, status: "experimental" },
  { id: "xai", label: "Grok Voice 3.0 (no Hebrew)", realtimeProvider: "xai", model: undefined, status: "available" },
] as const satisfies ReadonlyArray<{
  id: string;
  label: string;
  realtimeProvider: RealtimeProvider | null;
  model: string | null | undefined;
  status: EngineStatus;
}>;

export type AdminEngineOptionId = (typeof ADMIN_ENGINE_OPTIONS)[number]["id"];

export type EngineStatus = "default" | "available" | "experimental";
const STATUS_RANK: Record<EngineStatus, number> = { default: 0, available: 1, experimental: 2 };

/** A provider's best status among its options (null realtimeProvider = openai); undefined = no option. */
export function providerStatus(provider: RealtimeProvider, options: ReadonlyArray<{ realtimeProvider: RealtimeProvider | null; status: EngineStatus }> = ADMIN_ENGINE_OPTIONS): EngineStatus | undefined {
  const own = options.filter((o) => (o.realtimeProvider ?? "openai") === provider).map((o) => o.status);
  return own.sort((a, b) => STATUS_RANK[a] - STATUS_RANK[b])[0];
}

