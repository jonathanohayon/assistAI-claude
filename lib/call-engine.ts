// Which voice engine/model handled a call, for the admin Monitoring cards.
// Pure (tested in scripts/tests/call-engine.test.ts).
//
// The events API strips this data for non-admins (supplier names never reach
// tenants), so this module holds NO supplier names either: display names are
// derived from the model id itself, so tenant bundles stay free of them.

export type CallEngine = {
  /** Provider id as sent by the worker ("openai" | "gemini" | "xai" | "openai_live"). */
  provider: string;
  /** The real model id used for the call. */
  model: string;
  /** Where it was read from, most reliable first. */
  source: "engine" | "realtime_provider" | "usage";
  /** Set only when the call fell back (`realtime_provider_fallback` { from, to })
   *  and the resolved engine is the `to` side: the provider id that refused first. */
  fallbackFrom?: string;
  /** That first provider's model id, when an earlier event of the call named it. */
  fallbackFromModel?: string;
};

type EventLike = {
  event: string;
  metadata?: Record<string, unknown> | null;
  createdAt?: string;
};

/** The call's events oldest first. Callers may pass either order: when every
 *  event carries `createdAt` they are sorted (stable); otherwise the given
 *  order is taken as chronological. */
function chronological(events: readonly EventLike[]): readonly EventLike[] {
  if (!events.every((e) => typeof e.createdAt === "string")) return events;
  return [...events].sort((a, b) => a.createdAt!.localeCompare(b.createdAt!));
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Resolution order (agreed with tamaraVlad, 2026-11-03):
 * 1. the LATEST `metadata.engine = { provider, model }` of the call: since the
 *    worker's provider fallback, call_started may name the provider that
 *    refused while call_metrics / call_ended name the one that served the call;
 * 2. the call's `realtime_provider` event `{ provider, model }` (calls since 2026-11-03 ~14:11Z);
 * 3. `call_metrics.metadata.usage.model`: older calls were all OpenAI and that
 *    field held the real OpenAI model;
 * 4. null, shown as "—". Never the tenant's CURRENT model: it may have changed
 *    since the call.
 */
export function resolveCallEngine(events: readonly EventLike[]): CallEngine | null {
  const ordered = chronological(events);
  const resolved = resolveServedEngine(ordered);
  if (!resolved) return null;
  // Fallback: annotate only when the resolved engine is the provider the call
  // switched TO (a call still running on the refused side keeps its engine).
  for (let i = ordered.length - 1; i >= 0; i--) {
    const e = ordered[i]!;
    if (e.event !== "realtime_provider_fallback") continue;
    const m = obj(e.metadata);
    const from = str(m?.from);
    const to = str(m?.to);
    if (!from || !to || from === to || to !== resolved.provider) break;
    const fromModel = engineModelOf(ordered, from);
    return { ...resolved, fallbackFrom: from, ...(fromModel ? { fallbackFromModel: fromModel } : {}) };
  }
  return resolved;
}

/** The model id an engine event of the call gave for `provider`, if any. */
function engineModelOf(events: readonly EventLike[], provider: string): string {
  for (const e of events) {
    const engine = obj(obj(e.metadata)?.engine);
    if (str(engine?.provider) === provider && str(engine?.model)) return str(engine?.model);
  }
  return "";
}

function resolveServedEngine(events: readonly EventLike[]): CallEngine | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const engine = obj(obj(events[i]!.metadata)?.engine);
    const provider = str(engine?.provider);
    const model = str(engine?.model);
    if (provider && model) return { provider, model, source: "engine" };
  }
  for (const e of events) {
    if (e.event !== "realtime_provider") continue;
    const m = obj(e.metadata);
    const provider = str(m?.provider);
    const model = str(m?.model);
    if (provider && model) return { provider, model, source: "realtime_provider" };
  }
  for (const e of events) {
    const model = str(obj(obj(e.metadata)?.usage)?.model);
    if (model) return { provider: "openai", model, source: "usage" };
  }
  return null;
}

/**
 * "gpt-realtime-2.1" stays as is (OpenAI ids are what admins know);
 * "grok-voice-3.0" → "Grok Voice 3.0", "gemini-3.8-live" → "Gemini 3.8 Live".
 */
export function engineDisplayName(engine: Pick<CallEngine, "provider" | "model">): string {
  // #671: OpenAI GPT-Live, by its own name (« GPT-Live 1.1 »; « GPT-Live » without a version).
  if (engine.provider === "openai_live" || engine.model.startsWith("gpt-live")) {
    const v = /^gpt-live-?(.*)$/.exec(engine.model)?.[1] ?? "";
    return v ? `GPT-Live ${v}` : "GPT-Live";
  }
  if (engine.provider === "openai" || engine.model.startsWith("gpt-")) return engine.model;
  return engine.model
    .split("-")
    .filter(Boolean)
    .map((part) => (/^[a-z]/.test(part) ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(" ");
}

/**
 * The refused side of a fallback call for display ("Grok Voice 3.0"), or null
 * when the call did not fall back. Without a known model, the provider id.
 */
export function fallbackFromDisplayName(engine: CallEngine): string | null {
  if (!engine.fallbackFrom) return null;
  if (engine.fallbackFromModel) return engineDisplayName({ provider: engine.fallbackFrom, model: engine.fallbackFromModel });
  return engine.fallbackFrom === "openai_live" ? "GPT-Live" : engine.fallbackFrom;
}

/** "per_minute" when the cost is billed by the minute (no token counts). */
export function callPricing(events: readonly EventLike[]): "tokens" | "per_minute" | null {
  for (const e of events) {
    const p = str(obj(obj(e.metadata)?.usage)?.pricing);
    if (p === "tokens" || p === "per_minute") return p;
    // #671: GPT-Live's per-minute price (a floor: backend tokens apart).
    if (p === "per_minute_floor") return "per_minute";
  }
  return null;
}
