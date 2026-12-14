// ADMIN-ONLY (issue #670): the per-minute costs of the reception « Moteur
// vocal » select (VoiceAdminFields). No new endpoint: its four options ARE
// ADMIN_ENGINE_OPTIONS, the catalogue's reception options, so the costs are
// GET /api/admin/product-catalogue → engineOptions.reception.options[i].cost
// (tamaraVlad, feat/per-minute-estimates), matched by (engine, model).
// Imported ONLY by VoiceAdminFields, which VoiceBrick loads for admins only:
// a tenant page never even attempts this fetch (pinned by
// scripts/tests/admin-engine-prices.test.ts).
// Contract: an admin response carries the key `cost` on every option
// (null = no figure → « prix inconnu »); the key absent = no price. A fetch
// that fails (network, non-200, bad JSON) → null: the select renders
// normally, with no price and no line.

import { ADMIN_ENGINE_OPTIONS, type AdminEngineOptionId, type RealtimeProvider } from "@/lib/realtime-provider";
import type { EngineCost } from "@/lib/admin-engine-cost";
import type { GptLiveBanner } from "@/lib/gpt-live-copy";

export const RECEPTION_COSTS_URL = "/api/admin/product-catalogue";

/** THE mapping (one place): each select option ↔ the catalogue's reception option (engine, model). */
export const RECEPTION_OPTION_MATCH: Record<AdminEngineOptionId, { engine: RealtimeProvider; model: string | null }> = Object.fromEntries(
  ADMIN_ENGINE_OPTIONS.map((o) => [o.id, { engine: o.realtimeProvider ?? "openai", model: o.model ?? null }]),
) as Record<AdminEngineOptionId, { engine: RealtimeProvider; model: string | null }>;

/** THE short engine names (one place): the compact price list under the reception select. */
export const ENGINE_SHORT_NAME: Record<AdminEngineOptionId, string> = {
  // VP 14/12: the default option reads « OpenAI (par défaut) »; the pinned one stays « OpenAI 2.1 ».
  // French text: the admin screens render French only today (/admin/users/[id] pins fr).
  "openai-default": "OpenAI (par défaut)",
  "openai-2.1": "OpenAI 2.1",
  gemini: "Gemini",
  xai: "Grok",
};

export type ReceptionEngineCosts = Partial<Record<AdminEngineOptionId, EngineCost | null>>;

/** The select's costs from a catalogue response body: an option gets a key only when its match carries one; else null (not a usable response). */
export function receptionEngineCosts(body: unknown): ReceptionEngineCosts | null {
  const options = (body as { engineOptions?: { reception?: { options?: unknown } } } | null)?.engineOptions?.reception?.options;
  if (!Array.isArray(options)) return null;
  const out: ReceptionEngineCosts = {};
  for (const [id, m] of Object.entries(RECEPTION_OPTION_MATCH) as [AdminEngineOptionId, { engine: RealtimeProvider; model: string | null }][]) {
    const o = options.find(
      (x): x is { cost?: unknown } => !!x && typeof x === "object" && (x as { engine?: unknown }).engine === m.engine && ((x as { model?: unknown }).model ?? null) === m.model,
    );
    if (o && Object.prototype.hasOwnProperty.call(o, "cost") && o.cost !== undefined) out[id] = o.cost as EngineCost | null;
  }
  return out;
}

/** The admin fetch: the costs, or null on any failure (network, non-200, bad JSON). Never throws. */
export async function loadReceptionEngineCosts(fetchFn: typeof fetch = fetch): Promise<ReceptionEngineCosts | null> {
  try {
    const res = await fetchFn(RECEPTION_COSTS_URL, { cache: "no-store" });
    if (!res.ok) return null;
    return receptionEngineCosts(await res.json());
  } catch {
    return null;
  }
}

// ── #671 GPT-Live (admin-only): the viewed account's state + its price ──────

/** The account's GPT-Live state from GET /api/admin/users/[id]/engine, or null (not usable). */
export function receptionGptLive(body: unknown): GptLiveBanner | null {
  const g = (body as { gptLive?: unknown } | null)?.gptLive;
  if (!g || typeof g !== "object") return null;
  const x = g as { on?: unknown; servable?: unknown; reason?: unknown; cost?: unknown };
  if (typeof x.on !== "boolean" || typeof x.servable !== "boolean") return null;
  const reason = x.reason === "language" || x.reason === "no_reception" ? x.reason : undefined;
  return { on: x.on, servable: x.servable, ...(reason ? { reason } : {}), cost: (x.cost ?? null) as GptLiveBanner["cost"] };
}

/** The admin fetch for the viewed account; null on any failure or without an account. Never throws. */
export async function loadReceptionGptLive(userId: string | null, fetchFn: typeof fetch = fetch): Promise<GptLiveBanner | null> {
  if (!userId) return null;
  try {
    const res = await fetchFn(`/api/admin/users/${encodeURIComponent(userId)}/engine`, { cache: "no-store" });
    if (!res.ok) return null;
    return receptionGptLive(await res.json());
  } catch {
    return null;
  }
}
