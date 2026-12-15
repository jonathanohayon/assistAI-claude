// The MEASURED per-minute cost of an engine / model (issue #675, VP 15/12),
// for the ADMIN engine dropdowns only: Σ the worker's own per-call cost /
// Σ the calls' minutes, over the last MEASURED_WINDOW_DAYS days.
//
// The cost is the one the worker reports with each call (agent.ts
// reportUsage → `openai_usage` event, metadata.costUsd: src/pricing.ts, the
// supplier's PUBLIC prices per token type or per minute, frozen at call
// time). Finance is NOT changed by this: it keeps its own rule.
//
// Rules (VP 15/12):
//   - a call whose worker cost is missing or zero (old rows, a failed report)
//     is left out of BOTH sums: its minutes never dilute the figure;
//   - a call with no minutes, an unknown engine or no model is left out too
//     (it can't be attributed to one dropdown option);
//   - the figure shows only with ≥ MEASURED_MIN_CALLS calls AND
//     ≥ MEASURED_MIN_SECONDS of what remains; else the caller falls back to
//     the code figure (lib/finance/rates.ts perMinuteDisplay).
// Pure: no DB here (the loader is measured-per-minute-storage.ts).

import { REALTIME_PROVIDERS, type RealtimeProvider } from "../realtime-provider";

export const MEASURED_WINDOW_DAYS = 30;
export const MEASURED_MIN_CALLS = 10;
export const MEASURED_MIN_SECONDS = 30 * 60;

/** One call, as reported by the worker. */
export type MeasuredCallRow = {
  provider: string | null;
  model: string | null;
  seconds: number | null;
  costUsd: number | null;
};

export type MeasuredFigure = {
  usdPerMinute: number;
  calls: number;
  /** Minutes, rounded to 1 decimal. */
  minutes: number;
  windowDays: number;
};

/** (engine, model) → its measured figure; only the pairs that meet the sample. */
export type MeasuredPerMinute = ReadonlyMap<string, MeasuredFigure>;

export const measuredKey = (engine: RealtimeProvider, model: string): string => `${engine}\u0000${model}`;

const isProvider = (p: unknown): p is RealtimeProvider =>
  typeof p === "string" && (REALTIME_PROVIDERS as readonly string[]).includes(p);
const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** The per-(engine, model) figures of a set of calls. */
export function foldMeasuredPerMinute(rows: readonly MeasuredCallRow[], windowDays: number = MEASURED_WINDOW_DAYS): MeasuredPerMinute {
  const acc = new Map<string, { cost: number; seconds: number; calls: number }>();
  for (const r of rows) {
    if (!isProvider(r.provider) || typeof r.model !== "string" || r.model.trim() === "") continue;
    if (!positive(r.costUsd) || !positive(r.seconds)) continue;
    const k = measuredKey(r.provider, r.model);
    const g = acc.get(k) ?? { cost: 0, seconds: 0, calls: 0 };
    g.cost += r.costUsd;
    g.seconds += r.seconds;
    g.calls += 1;
    acc.set(k, g);
  }
  const out = new Map<string, MeasuredFigure>();
  for (const [k, g] of acc) {
    if (g.calls < MEASURED_MIN_CALLS || g.seconds < MEASURED_MIN_SECONDS) continue;
    out.set(k, {
      usdPerMinute: g.cost / (g.seconds / 60),
      calls: g.calls,
      minutes: Math.round((g.seconds / 60) * 10) / 10,
      windowDays,
    });
  }
  return out;
}

/** The figure of one dropdown option, or null (no model, or below the sample). */
export function measuredFor(
  measured: MeasuredPerMinute | null | undefined,
  engine: RealtimeProvider,
  model: string | null | undefined,
): MeasuredFigure | null {
  if (!measured || !model) return null;
  return measured.get(measuredKey(engine, model)) ?? null;
}
