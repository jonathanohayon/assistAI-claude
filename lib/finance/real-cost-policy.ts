// ADMIN-ONLY: the rules and labels of the "coût réel par minute" tile of the
// admin Finance box. Import-free on purpose: the client tile
// (app/admin/finance/RealCostTable.tsx) reads these constants, the server
// loader (lib/finance/real-cost.ts) applies them, and nothing else comes
// along into the bundle.

/** The window: the last 30 × 24 h before "now" (a fixed duration, not calendar days). */
export const REAL_COST_WINDOW_DAYS = 30;
export const REAL_COST_WINDOW_MS = REAL_COST_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** A call counts when duration_seconds >= 20 (a call at exactly 20 s is included). */
export const REAL_COST_MIN_CALL_SECONDS = 20;

/** A figure built from fewer measured calls than this is labelled LOW_SAMPLE_LABEL. */
export const LOW_SAMPLE_MIN_CALLS = 20;
export const LOW_SAMPLE_LABEL = "échantillon faible";

/**
 * The token rates the worker priced OpenAI / Gemini calls with. Shown next to
 * every token-priced figure, never next to a per-minute (xAI) one. The ONE
 * place this label lives. The worker's rates (src/pricing.ts) were verified
 * against the published price pages on 2026-12-08 (worker #80);
 * scripts/tests/real-cost-per-minute-ui.test.ts pins that the tile reads it from here.
 */
export const TOKEN_RATES_LABEL = "tarifs vérifiés le 08/12/2026";

/** Engines the worker prices by tokens (the others, xAI, by the minute). */
const TOKEN_PRICED_PROVIDERS: readonly string[] = ["openai", "gemini"];

export function isTokenPriced(provider: string): boolean {
  return TOKEN_PRICED_PROVIDERS.includes(provider);
}

/** One (engine, model) group of the last 30 days. Every USD figure is per minute unless named otherwise. */
export interface RealCostRow {
  /** calls.realtime_provider, else the call_metrics usage.provider, else "unknown". */
  provider: string;
  /** calls.realtime_model, else the call_metrics usage.model; null when unknown. */
  model: string | null;
  /** Included calls WITH a measured cost (call_metrics usage.costUsd). */
  calls: number;
  /** Included calls with no call_metrics, or one without a numeric usage.costUsd: never counted as 0. */
  unmeasured: number;
  /** Σ minutes of the measured calls. */
  minutes: number;
  /** Σ usage.costUsd of the measured calls. */
  costUsd: number;
  /** Σ costUsd ÷ Σ minutes; null when no measured call. */
  costPerMinuteUsd: number | null;
  /** Mean of each call's costUsd ÷ minutes; null when no measured call. */
  meanPerCallUsd: number | null;
  /** Median of each call's cost per minute (linear interpolation); null when no measured call. */
  medianPerCallUsd: number | null;
  /** Spread of each call's cost per minute: 10th and 90th percentiles (linear interpolation). */
  p10PerCallUsd: number | null;
  p90PerCallUsd: number | null;
  /** calls < LOW_SAMPLE_MIN_CALLS. */
  lowSample: boolean;
  /** isTokenPriced(provider): the figure depends on TOKEN_RATES_LABEL's rates. */
  tokenPriced: boolean;
}

export interface RealCostResponse {
  /** ISO instants: calls with since <= created_at <= until. */
  since: string;
  until: string;
  windowDays: number;
  minCallSeconds: number;
  rows: RealCostRow[];
  /** Σ rows.unmeasured. */
  unmeasuredTotal: number;
}
