// Rate card pour l'estimation des coûts (admin Finance). CLIENT-SAFE : pas
// d'import lib/db ici, le form admin l'importe côté client. La persistance
// vit dans lib/finance/rates-storage.ts (server-only). Toutes les valeurs
// sont en USD (l'admin veut « le montant en dollar ») et éditables depuis
// /admin → tuile Finance. Ce sont des ESTIMATIONS tant que le worker ne
// streame pas l'usage réel des tokens OpenAI (event `openai_usage`).

import { REALTIME_PROVIDERS, type RealtimeProvider } from "../realtime-provider";
import { measuredFor, type MeasuredPerMinute } from "./measured-per-minute";

/**
 * Per-minute engine cost, USD, per engine and model ("*" = any model of that
 * engine without its own entry). ADDITIVE to the keys above (E1 of the
 * engine override): nothing reads it on the cost path yet.
 *
 * Defaults, and why the others are absent (never an invented price):
 *   xai "*"   0.08  the worker's pricing (src/pricing.ts XAI_USD_PER_MINUTE,
 *                   xAI pricing page: grok-voice-3.0 $0.08 / min of session).
 *   openai    none  OpenAI bills per token. The finance code does NOT derive
 *                   a per-minute figure from the token rates: its only
 *                   per-minute number is the flat openaiUsdPerMinute fallback
 *                   above (a placeholder). Deriving one would need a
 *                   tokens-per-minute figure the repo does not hold, so the
 *                   key stays absent and perMinuteUsdFor() falls back to
 *                   openaiUsdPerMinute for OpenAI.
 *   gemini    none  Gemini Live bills per token (worker src/pricing.ts) and
 *                   there is no per-minute fallback anywhere: absent, and
 *                   perMinuteUsdFor() returns null (unknown).
 * The admin may add any entry through PUT /api/admin/cost-rates.
 * These defaults are what the normaliser fills in (and an admin save writes);
 * the admin DISPLAY reads the STORED table + PER_MINUTE_CODE_FIGURES instead
 * (perMinuteDisplay, below).
 */
export type PerMinuteUsd = Record<RealtimeProvider, Record<string, number>>;

export const DEFAULT_PER_MINUTE_USD: PerMinuteUsd = {
  openai: {},
  gemini: {},
  xai: { "*": 0.08 },
};

export interface CostRates {
  // ── OpenAI Realtime ──────────────────────────────────────────────
  // Fallback quand l'usage token réel n'est pas (encore) loggué : coût
  // estimé = minutes d'appel × ce taux.
  openaiUsdPerMinute: number;
  // Utilisés quand des events `openai_usage` existent (tokens réels).
  openaiUsdPerInputToken: number;
  openaiUsdPerOutputToken: number;
  openaiUsdPerCachedInputToken: number;

  // ── Twilio voix ──────────────────────────────────────────────────
  twilioInboundUsdPerMinute: number;
  twilioOutboundUsdPerMinute: number;
  twilioNumberUsdPerMonth: number;
  /**
   * Transferred calls (SIP REFER): Twilio bridges the caller to the business
   * on a new OUTBOUND leg and keeps the inbound leg up meanwhile. We never
   * see that conversation, so its length is this assumed average (minutes)
   * — an ESTIMATE, priced at inbound + outbound rates.
   */
  transferAvgMinutes: number;

  // ── WhatsApp ─────────────────────────────────────────────────────
  whatsappUsdPerMessage: number;

  // ── Infra fixe (LiveKit, hébergement…) — coût mensuel global ──────
  infraUsdPerMonth: number;

  // ── FX pour convertir le revenu (EUR/ILS) → USD (marge) ──────────
  eurToUsd: number;
  ilsToUsd: number;

  // ── Per engine / model per-minute (additive, see PerMinuteUsd) ───
  perMinuteUsd: PerMinuteUsd;
}

// Placeholders raisonnables — l'admin ajuste depuis l'UI. Ordres de grandeur
// publics 2025/2026 ; à confirmer sur les factures réelles.
export const DEFAULT_COST_RATES: CostRates = {
  openaiUsdPerMinute: 0.3,
  openaiUsdPerInputToken: 0.00004, // ~$40 / 1M tokens (audio in)
  openaiUsdPerOutputToken: 0.00008, // ~$80 / 1M tokens (audio out)
  openaiUsdPerCachedInputToken: 0.0000004,
  twilioInboundUsdPerMinute: 0.0085,
  twilioOutboundUsdPerMinute: 0.14,
  twilioNumberUsdPerMonth: 1.15,
  transferAvgMinutes: 3,
  whatsappUsdPerMessage: 0.02,
  infraUsdPerMonth: 0,
  eurToUsd: 1.08,
  ilsToUsd: 0.27,
  perMinuteUsd: DEFAULT_PER_MINUTE_USD,
};

/** The flat numeric keys (every key but perMinuteUsd), in their historic order. */
type NumericKey = Exclude<keyof CostRates, "perMinuteUsd">;
const KEYS = (Object.keys(DEFAULT_COST_RATES) as (keyof CostRates)[]).filter(
  (k): k is NumericKey => k !== "perMinuteUsd",
);

/** Coerce une valeur arbitraire en nombre fini >= 0, sinon le défaut. */
function num(v: unknown, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Normalise un objet partiel/inconnu en CostRates complet et sûr. */
export function normalizeCostRates(raw: unknown): CostRates {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const out = {} as CostRates;
  for (const k of KEYS) {
    out[k] = num(obj[k], DEFAULT_COST_RATES[k]);
  }
  // Additive key, last: absent or failing the strict parse → the defaults.
  out.perMinuteUsd = parsePerMinuteUsd(obj.perMinuteUsd) ?? structuredClone(DEFAULT_PER_MINUTE_USD);
  return out;
}

// ── perMinuteUsd: strict parse, admin write, lookup ─────────────────────

const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isEngine = (e: string): e is RealtimeProvider => (REALTIME_PROVIDERS as readonly string[]).includes(e);
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isModelKey = (k: string) => k === "*" || MODEL_RE.test(k);
const isRate = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** STRICT: exactly the three engines, each { "*" | model id → number ≥ 0 }. Else null. */
export function parsePerMinuteUsd(x: unknown): PerMinuteUsd | null {
  if (!isPlainObject(x)) return null;
  const keys = Object.keys(x);
  if (keys.length !== REALTIME_PROVIDERS.length || !keys.every(isEngine)) return null;
  const out = {} as PerMinuteUsd;
  for (const e of REALTIME_PROVIDERS) {
    const entry = x[e];
    if (!isPlainObject(entry)) return null;
    const parsed: Record<string, number> = {};
    for (const [m, v] of Object.entries(entry)) {
      if (!isModelKey(m) || !isRate(v)) return null;
      parsed[m] = v;
    }
    out[e] = parsed;
  }
  return out;
}

export type CostRatesWrite =
  | { ok: true; value: CostRates; changed: boolean }
  | { ok: false; error: "invalid_cost_rates"; fields: string[] };

/**
 * The PUT /api/admin/cost-rates write, from the RAW parsed body (`{ rates }`
 * or the rates object itself, as today). A PARTIAL update over `stored`:
 *   - Historic numeric keys: OMITTED → the stored value, unchanged. Present →
 *     must be what the historic coercion accepts (a finite number >= 0, or a
 *     numeric string); anything else (negative, NaN, null, boolean, "",
 *     object…) → refused naming every bad key, nothing written. Unknown keys
 *     are ignored, as before.
 *   - perMinuteUsd: OMITTED → the stored value, unchanged. Present → a
 *     partial patch { engine: { model | "*": number ≥ 0 | null } } merged
 *     onto the stored value (null removes the entry). Any unknown engine,
 *     bad model id or bad amount → refused naming every path, nothing written.
 *   - A body that is not an object (or whose `rates` is not one) → refused
 *     (fields ["rates"]). `{}` / `{ rates: {} }` → accepted, nothing changes.
 * The Finance form posts every key, so its result is identical to before.
 */
export function costRatesWrite(stored: CostRates, body: unknown): CostRatesWrite {
  const raw = isPlainObject(body) ? (body.rates ?? body) : body;
  if (!isPlainObject(raw)) return { ok: false, error: "invalid_cost_rates", fields: ["rates"] };
  const bad: string[] = [];
  const next: CostRates = { ...normalizeCostRates(stored), perMinuteUsd: structuredClone(stored.perMinuteUsd) };
  for (const k of KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, k) || raw[k] === undefined) continue;
    const v = raw[k];
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    if (Number.isFinite(n) && n >= 0) next[k] = n;
    else bad.push(k);
  }
  const patch = raw.perMinuteUsd;
  if (patch !== undefined) {
    if (!isPlainObject(patch)) bad.push("perMinuteUsd");
    else {
      for (const [e, entry] of Object.entries(patch)) {
        if (!isEngine(e) || !isPlainObject(entry)) {
          bad.push(`perMinuteUsd.${e}`);
          continue;
        }
        for (const [m, v] of Object.entries(entry)) {
          if (!isModelKey(m) || !(v === null || isRate(v))) {
            bad.push(`perMinuteUsd.${e}.${m}`);
            continue;
          }
          if (v === null) delete next.perMinuteUsd[e][m];
          else next.perMinuteUsd[e][m] = v;
        }
      }
    }
  }
  if (bad.length) return { ok: false, error: "invalid_cost_rates", fields: bad };
  return { ok: true, value: next, changed: JSON.stringify(next) !== JSON.stringify(stored) };
}

// ── The admin DISPLAY of a per-minute cost (engine dropdowns, banner) ───
// NOT read by admin Finance (it reads openaiUsdPerMinute and the token rates:
// lib/finance/openai-cost.ts, by-engine.ts). Two sources, per engine / model:
//   - "stored": the admin rate card's perMinuteUsd row (the admin's own
//     number) WINS for every key it defines;
//   - "code": PER_MINUTE_CODE_FIGURES below fills the keys it doesn't define.
// The flat openaiUsdPerMinute placeholder is never shown here.

/** "published" = the supplier's own per-minute price; "floor" = derived from token prices: a LOWER bound, never a plain price. */
export type PerMinuteKind = "published" | "floor";

export type PerMinuteCodeFigure = {
  usd: number;
  kind: PerMinuteKind;
  /** The supplier's own page the figure comes from. */
  source: string;
  /** The day it was read (YYYY-MM-DD). */
  readOn: string;
  /** How a « floor » was derived (empty for a published price). */
  assumption: string;
};

/**
 * The code's per-minute figures, keyed by the model the call actually runs
 * (lib/engine-override.ts runningModel: OpenAI = the served model; Gemini /
 * Grok = REALTIME_PROVIDER_MODEL). Nothing invented: an engine / model absent
 * here and from the stored table is « prix inconnu » (null).
 */
/** Gemini 4 Live's audio prices per minute, Google's pricing page (gemini-4-live, paid tier), read 2026-12-16. */
export const GEMINI_4_LIVE_AUDIO_IN_PER_MIN = 0.005;
export const GEMINI_4_LIVE_AUDIO_OUT_PER_MIN = 0.018;

export const PER_MINUTE_CODE_FIGURES: Readonly<Record<RealtimeProvider, Readonly<Record<string, PerMinuteCodeFigure>>>> = {
  openai: {
    // OpenAI: « Audio tokens in user messages are 1 token per 100 ms of audio,
    // while audio tokens in assistant messages are 1 token per 50ms of audio »
    // (voice-latency-cost guide) → 600 in / 1,200 out tokens per minute of
    // audio, at $32 / $64 per 1M (the model page).
    "gpt-realtime-2.1": {
      usd: 0.048,
      kind: "floor",
      source: "https://developers.openai.com/api/docs/guides/voice-latency-cost.md?api=realtime + https://developers.openai.com/api/docs/models/gpt-realtime-2.1",
      readOn: "2026-12-14",
      assumption:
        "audio only: the caller speaks half the minute (300 in tokens × $32/1M) and the agent half (600 out tokens × $64/1M) = $0.0096 + $0.0384; EXCLUDES the instructions + conversation context re-billed as input on every response, so the real cost is higher",
    },
  },
  gemini: {
    // The model we run (lib/realtime-provider.ts REALTIME_PROVIDER_MODEL.gemini).
    // Google's pricing page, section gemini-4-live, paid tier, read 2026-12-16
    // (https://aistudio.google.com/docs/pricing; the same figures on
    // https://aistudio.google.com/docs/models/gemini-4-live):
    //   input « $3.00 or $0.005/min (audio) » (text « $0.75 »),
    //   output « $12.00 or $0.018/min (audio) » (text « $4.50 »).
    // A FLOOR (admin: « dès ≈ »): audio only, the caller's microphone the
    // whole minute + the agent speaking half of it.
    "gemini-4-live": {
      usd: Math.round((GEMINI_4_LIVE_AUDIO_IN_PER_MIN + GEMINI_4_LIVE_AUDIO_OUT_PER_MIN / 2) * 1e6) / 1e6,
      kind: "floor",
      source: "https://aistudio.google.com/docs/pricing (gemini-4-live) + https://aistudio.google.com/docs/models/gemini-4-live",
      readOn: "2026-12-16",
      assumption:
        "audio only, Google's own per-minute audio prices for Gemini 4 Live: input « $0.005/min » for the whole minute (the microphone streams continuously) + output « $0.018/min » for half of it = $0.005 + $0.009; EXCLUDES text / instructions tokens ($0.75 in / $4.50 out per 1M) and any context billing (not stated by Google)",
    },
    // The previous model: kept so older calls still price. Google calls 3.8
    // Live « previous-generation … we recommend updating to Gemini 4 Live ».
    "gemini-3.8-live": {
      usd: 0.014,
      kind: "floor",
      source: "https://aistudio.google.com/docs/models/gemini-3.8-live",
      readOn: "2026-12-14",
      assumption:
        "audio only, Google's own per-minute audio prices: input « $0.005/min » for the whole minute (the microphone streams continuously) + output « $0.018/min » for half of it = $0.005 + $0.009; EXCLUDES text / instructions tokens and any context billing (not stated by Google)",
    },
  },
  xai: {
    "grok-voice-3.0": {
      usd: 0.08,
      kind: "published",
      source: "https://docs.grok.com/developers/models",
      readOn: "2026-12-14",
      assumption: "",
    },
  },
};

/**
 * #671 OpenAI GPT-Live (admin-only engine, not a RealtimeProvider): its
 * published per-minute price. The backend model's tokens and tool charges are
 * billed SEPARATELY (the admin label says « + modèle de fond à part »).
 */
export const GPT_LIVE_CODE_FIGURE: Readonly<PerMinuteCodeFigure> = {
  usd: 0.05,
  kind: "published",
  source: "https://platform.openai.com/docs/models/gpt-live-1.1 (pricing: $0.05 / min active, $0.02 / min standby; backend model billed separately)",
  readOn: "2026-12-14",
  assumption: "",
};

export type PerMinuteDisplay =
  | { usdPerMinute: number; source: "stored" }
  | { usdPerMinute: number; source: "measured"; calls: number; minutes: number; windowDays: number }
  | { usdPerMinute: number; source: "code"; kind: PerMinuteKind };

const has = (o: Record<string, unknown> | undefined, k: string): boolean => !!o && Object.prototype.hasOwnProperty.call(o, k);

/**
 * The per-minute figure the admin display shows for an engine / model:
 * the STORED rate card row first (model key, else "*"), then the MEASURED
 * figure of our own calls (#675: `measured`, model key only, null = none), then
 * the code figure (model key, else "*"), else null (« prix inconnu »). `stored` = the
 * rate card's perMinuteUsd as STORED (null when the row has none): never the
 * defaults the normaliser fills in. Pure.
 */
export function perMinuteDisplay(
  stored: PerMinuteUsd | null,
  engine: RealtimeProvider,
  model: string | null | undefined,
  code: Readonly<Record<RealtimeProvider, Readonly<Record<string, PerMinuteCodeFigure>>>> = PER_MINUTE_CODE_FIGURES,
  measured: MeasuredPerMinute | null = null,
): PerMinuteDisplay | null {
  const s = stored?.[engine];
  if (model && has(s, model)) return { usdPerMinute: s![model]!, source: "stored" };
  if (has(s, "*")) return { usdPerMinute: s!["*"]!, source: "stored" };
  // #675: the worker's own cost on our calls of the last 30 days, when the sample is large enough.
  const m = measuredFor(measured, engine, model);
  if (m) return { usdPerMinute: m.usdPerMinute, source: "measured", calls: m.calls, minutes: m.minutes, windowDays: m.windowDays };
  const c = code[engine];
  const fig = model && has(c as Record<string, unknown>, model) ? c[model] : has(c as Record<string, unknown>, "*") ? c["*"] : undefined;
  return fig ? { usdPerMinute: fig.usd, source: "code", kind: fig.kind } : null;
}

/**
 * Per-minute cost of an engine/model: its model entry, else its "*" entry;
 * for OpenAI without one, the existing openaiUsdPerMinute fallback; else
 * null (unknown — never a guessed price).
 */
export function perMinuteUsdFor(
  rates: Pick<CostRates, "perMinuteUsd" | "openaiUsdPerMinute">,
  engine: RealtimeProvider,
  model: string | null | undefined,
): number | null {
  const entry = rates.perMinuteUsd[engine] ?? {};
  if (model && Object.prototype.hasOwnProperty.call(entry, model)) return entry[model]!;
  if (Object.prototype.hasOwnProperty.call(entry, "*")) return entry["*"]!;
  return engine === "openai" ? rates.openaiUsdPerMinute : null;
}
