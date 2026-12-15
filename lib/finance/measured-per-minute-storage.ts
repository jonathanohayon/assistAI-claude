// Server-only loader for the MEASURED per-minute figures (issue #675): one
// grouped read of the last MEASURED_WINDOW_DAYS days of worker usage events,
// one row PER CALL, folded by lib/finance/measured-per-minute.ts. Read-only;
// the admin endpoints only. Never the voice-try account (#669), as Finance.
// The engine / model of an event are resolved exactly as Finance's per-engine
// box does (lib/finance/cost.ts EFFECTIVE_PROVIDER / EFFECTIVE_MODEL).

import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { EFFECTIVE_MODEL, EFFECTIVE_PROVIDER, EVENT_CALL_ID, OPENAI_USAGE_EVENT } from "@/lib/finance/cost";
import {
  MEASURED_WINDOW_DAYS,
  foldMeasuredPerMinute,
  type MeasuredCallRow,
  type MeasuredPerMinute,
} from "@/lib/finance/measured-per-minute";
import { notTryAccount } from "@/lib/voice-try/predicate";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The window's calls, one row each: (engine, model, Σ seconds, Σ worker cost). */
export async function loadMeasuredCallRows(now: Date): Promise<MeasuredCallRow[]> {
  const from = new Date(now.getTime() - MEASURED_WINDOW_DAYS * DAY_MS);
  const rows = await db
    .select({
      provider: EFFECTIVE_PROVIDER,
      model: EFFECTIVE_MODEL,
      seconds: sql<number>`coalesce(sum((${events.metadata}->>'durationSeconds')::numeric),0)::float8`,
      // NULL when no event of the call carries a cost (left out by the fold).
      costUsd: sql<number | null>`sum((${events.metadata}->>'costUsd')::numeric)::float8`,
    })
    .from(events)
    .where(
      and(
        gte(events.createdAt, from),
        lt(events.createdAt, now),
        eq(events.event, OPENAI_USAGE_EVENT),
        notTryAccount(events.userId),
      ),
    )
    .groupBy(sql`coalesce(${EVENT_CALL_ID}, ${events.id}::text)`, sql`1`, sql`2`);
  return rows.map((r) => ({
    provider: r.provider == null ? null : String(r.provider),
    model: r.model == null ? null : String(r.model),
    seconds: r.seconds == null ? null : Number(r.seconds),
    costUsd: r.costUsd == null ? null : Number(r.costUsd),
  }));
}

/** The measured figures now; null when the read fails (the caller shows the code figure). */
export async function getMeasuredPerMinute(now: Date = new Date()): Promise<MeasuredPerMinute | null> {
  try {
    return foldMeasuredPerMinute(await loadMeasuredCallRows(now));
  } catch {
    return null;
  }
}
