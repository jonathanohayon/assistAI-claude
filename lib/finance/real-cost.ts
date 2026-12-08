// ADMIN-ONLY: the real cost per minute per engine and model over the last 30
// days, for the admin Finance box (GET /api/admin/real-cost-per-minute).
// Rules and labels: lib/finance/real-cost-policy.ts.
//
// Each call's real cost is the worker's own figure: the `call_metrics` event
// it logs at call end carries metadata.usage.costUsd (OpenAI / Gemini priced
// from tokens, xAI per minute). The JOIN KEY:
//   - worker: remoteLog stamps every event of a call with metadata.callId =
//     callIdFromRoomName(room name) (session context set at entry), and
//     postCallEnd sends the same currentCallId() as the calls/end `callId`;
//   - web: /api/calls/end stores it as calls.call_id (lib/call-end-body.ts
//     callInsertValues), /api/events keeps metadata.callId as sent.
// So: events.metadata->>'callId' = calls.call_id, same account
// (events.user_id = calls.user_id), the call's LATEST call_metrics. An empty
// call_id never joins. A call_metrics of another call or another account
// never mixes in. (The `openai_usage` event is NOT used: its metadata.callId
// is the raw room name, a different key.)
//
// One SQL statement: the 30-day scan of `calls`, one LATERAL lookup per call
// on events_call_id_idx (`metadata ? 'callId'` partial index), aggregates and
// percentiles in Postgres. No per-call round trip.

import { sql } from "drizzle-orm";

import { REAL_CALL_SQL } from "@/lib/calls/is-test";
import { db } from "@/lib/db";

import {
  LOW_SAMPLE_MIN_CALLS,
  REAL_COST_MIN_CALL_SECONDS,
  REAL_COST_WINDOW_DAYS,
  REAL_COST_WINDOW_MS,
  isTokenPriced,
  type RealCostResponse,
  type RealCostRow,
} from "./real-cost-policy";

type Row = Record<string, unknown>;
const rowsOf = (r: unknown): Row[] => (Array.isArray(r) ? r : ((r as { rows?: Row[] }).rows ?? [])) as Row[];

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const round4 = (n: number | null) => (n === null ? null : Math.round(n * 10000) / 10000);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The SQL groups → response rows (pure; exported for the tests). */
export function toRealCostRows(raw: Row[]): RealCostRow[] {
  return raw
    .map((r) => {
      const provider = String(r.provider ?? "unknown");
      const calls = Number(r.calls ?? 0);
      const seconds = Number(r.seconds ?? 0);
      const costUsd = Number(r.cost_usd ?? 0);
      const measured = calls > 0 && seconds > 0;
      return {
        provider,
        model: r.model == null ? null : String(r.model),
        calls,
        unmeasured: Number(r.unmeasured ?? 0),
        minutes: round2(seconds / 60),
        costUsd: round4(costUsd)!,
        costPerMinuteUsd: measured ? round4(costUsd / (seconds / 60)) : null,
        meanPerCallUsd: measured ? round4(num(r.mean)) : null,
        medianPerCallUsd: measured ? round4(num(r.median)) : null,
        p10PerCallUsd: measured ? round4(num(r.p10)) : null,
        p90PerCallUsd: measured ? round4(num(r.p90)) : null,
        lowSample: calls < LOW_SAMPLE_MIN_CALLS,
        tokenPriced: isTokenPriced(provider),
      };
    })
    .sort(
      (a, b) =>
        providerRank(a.provider) - providerRank(b.provider) ||
        a.provider.localeCompare(b.provider) ||
        b.calls - a.calls ||
        (a.model ?? "").localeCompare(b.model ?? ""),
    );
}

// Engines side by side: OpenAI, then xAI, then Gemini, then anything else.
const PROVIDER_ORDER = ["openai", "xai", "gemini"];
const providerRank = (p: string) => {
  const i = PROVIDER_ORDER.indexOf(p);
  return i < 0 ? PROVIDER_ORDER.length : i;
};

/** The window ending at `now`, inclusive at both ends. */
const windowStart = (now: Date) => new Date(now.getTime() - REAL_COST_WINDOW_MS);

/** The one aggregate statement (exported so the DB suite can EXPLAIN it). */
export function realCostQuery(now: Date) {
  const since = windowStart(now);
  return sql`
    WITH included AS (
      SELECT
        coalesce(nullif(c.realtime_provider, ''), nullif(m.provider, ''), 'unknown') AS provider,
        coalesce(nullif(c.realtime_model, ''), nullif(m.model, '')) AS model,
        c.duration_seconds::float8 AS seconds,
        m.cost
      FROM calls c
      LEFT JOIN LATERAL (
        SELECT
          e.metadata->'usage'->>'provider' AS provider,
          e.metadata->'usage'->>'model' AS model,
          CASE WHEN jsonb_typeof(e.metadata->'usage'->'costUsd') = 'number'
                AND (e.metadata->'usage'->>'costUsd')::float8 >= 0
               THEN (e.metadata->'usage'->>'costUsd')::float8 END AS cost
        FROM events e
        WHERE e.metadata ? 'callId'
          AND (e.metadata->>'callId') = c.call_id
          AND e.event = 'call_metrics'
          AND e.user_id = c.user_id
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 1
      ) m ON c.call_id <> ''
      WHERE ${REAL_CALL_SQL}
        AND c.duration_seconds >= ${REAL_COST_MIN_CALL_SECONDS}
        AND c.created_at >= ${since.toISOString()}::timestamptz
        AND c.created_at <= ${now.toISOString()}::timestamptz
    )
    SELECT
      provider,
      model,
      (count(*) FILTER (WHERE cost IS NOT NULL))::int AS calls,
      (count(*) FILTER (WHERE cost IS NULL))::int AS unmeasured,
      coalesce(sum(cost) FILTER (WHERE cost IS NOT NULL), 0)::float8 AS cost_usd,
      coalesce(sum(seconds) FILTER (WHERE cost IS NOT NULL), 0)::float8 AS seconds,
      avg(cost * 60 / seconds) FILTER (WHERE cost IS NOT NULL) AS mean,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY cost * 60 / seconds) FILTER (WHERE cost IS NOT NULL) AS median,
      percentile_cont(0.1) WITHIN GROUP (ORDER BY cost * 60 / seconds) FILTER (WHERE cost IS NOT NULL) AS p10,
      percentile_cont(0.9) WITHIN GROUP (ORDER BY cost * 60 / seconds) FILTER (WHERE cost IS NOT NULL) AS p90
    FROM included
    GROUP BY provider, model
  `;
}

/** The tile's figures for the window ending at `now` (inclusive at both ends). */
export async function loadRealCostPerMinute(now: Date): Promise<RealCostResponse> {
  const since = windowStart(now);
  const rows = toRealCostRows(rowsOf(await db.execute(realCostQuery(now))));
  return {
    since: since.toISOString(),
    until: now.toISOString(),
    windowDays: REAL_COST_WINDOW_DAYS,
    minCallSeconds: REAL_COST_MIN_CALL_SECONDS,
    rows,
    unmeasuredTotal: rows.reduce((s, r) => s + r.unmeasured, 0),
  };
}
