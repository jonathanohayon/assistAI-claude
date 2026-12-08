// The `voice_contract_fallback` event (lib/voice/read.ts), written AT MOST
// ONCE per (stored row, reason) per UTC day: a dashboard load reading an
// unreadable voice must not write an event each time. SERVER-ONLY.
//
// The same pattern as the other once-per-day events and the number cap:
//   - the dedup key `<row kind>:<row id>:<reason>:<UTC day>` is stored in the
//     event's metadata (owner_digest_sent keeps its `day` the same way);
//   - check + insert run in ONE transaction under a transaction-scoped
//     advisory lock on that key (lib/connectors/number-cap.ts), so two
//     concurrent reads (two replicas) write one row;
//   - the check reads events by user_id + event + created_at ≥ the start of
//     the UTC day (the shape the events (user_id, event, created_at) index serves).
// An in-process memo skips the query for a key already recorded today.
// Fire-and-forget: never throws, never blocks a read (read.ts does not await it).
// Metadata = the row's kind and id, the reason, the version, the reader: never
// the voice's content.

import { and, eq, gte, isNull, sql } from "drizzle-orm";

import { VOICE_CONTRACT_FALLBACK_EVENT, type VoiceContractFallback } from "@/lib/voice/read";

/** The UTC calendar day of `now` ("YYYY-MM-DD") and its first instant. */
export function utcDayOf(now: Date): { day: string; start: Date } {
  const day = now.toISOString().slice(0, 10);
  return { day, start: new Date(`${day}T00:00:00.000Z`) };
}

/** One row + one reason + one UTC day. A reader without a row id is keyed by its label. */
export function fallbackDedupKey(e: VoiceContractFallback, day: string): string {
  const kind = e.row?.kind ?? "unknown";
  const id = e.row?.id ?? e.where;
  return `${kind}:${id}:${e.reason}:${day}`;
}

export type FallbackRecord = {
  key: string;
  start: Date;
  now: Date;
  userId: string | null;
  message: string;
  metadata: Record<string, unknown>;
  /** The event name (default: voice_contract_fallback; M3's unknown-model warning reuses this store). */
  event?: string;
};

/** Writes the event unless one with the same key exists since `start`. true = written. */
export interface FallbackStore {
  recordOnce(r: FallbackRecord): Promise<boolean>;
}

export const LIVE_FALLBACK_STORE: FallbackStore = {
  async recordOnce(r) {
    const { db } = await import("@/lib/db");
    const { events } = await import("@/lib/db/schema");
    const { scrubbedEventRow } = await import("@/lib/event-pii");
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${r.key}))`);
      const [hit] = await tx
        .select({ id: events.id })
        .from(events)
        .where(
          and(
            r.userId ? eq(events.userId, r.userId) : isNull(events.userId),
            eq(events.event, r.event ?? VOICE_CONTRACT_FALLBACK_EVENT),
            gte(events.createdAt, r.start),
            sql`${events.metadata}->>'dedupKey' = ${r.key}`,
          ),
        )
        .limit(1);
      if (hit) return false;
      await tx.insert(events).values(
        scrubbedEventRow({
          level: "warn",
          source: "web",
          event: r.event ?? VOICE_CONTRACT_FALLBACK_EVENT,
          message: r.message,
          userId: r.userId,
          metadata: r.metadata,
          createdAt: r.now,
        }),
      );
      return true;
    });
  },
};

// Keys recorded today by this process (cleared when the UTC day changes).
let memoDay = "";
const memo = new Set<string>();

/** Tests only: forget what this process recorded. */
export function resetFallbackMemo(): void {
  memoDay = "";
  memo.clear();
}

export type FallbackEventDeps = { now: () => Date; store: FallbackStore };
const LIVE: FallbackEventDeps = { now: () => new Date(), store: LIVE_FALLBACK_STORE };

/** Never throws. Resolves true when this call wrote the day's event. */
export async function recordVoiceContractFallback(e: VoiceContractFallback, deps: FallbackEventDeps = LIVE): Promise<boolean> {
  try {
    const now = deps.now();
    const { day, start } = utcDayOf(now);
    const key = fallbackDedupKey(e, day);
    if (memoDay !== day) {
      memoDay = day;
      memo.clear();
    }
    if (memo.has(key)) return false;
    memo.add(key);
    const written = await deps.store.recordOnce({
      key,
      start,
      now,
      userId: e.row?.userId ?? null,
      // Admin-only (lib/engine-visibility.ts "voice_contract_"); no voice content.
      message: `A saved voice could not be read (${e.reason}); the usual voice was used.`,
      metadata: {
        dedupKey: key,
        day,
        reason: e.reason,
        version: e.version,
        where: e.where,
        rowKind: e.row?.kind ?? null,
        rowId: e.row?.id ?? null,
      },
    });
    if (written) console.warn(`[voice] ${VOICE_CONTRACT_FALLBACK_EVENT} ${key} (version ${e.version ?? "none"})`);
    return written;
  } catch {
    // Fail-open: the event never changes nor fails the read. The memo keeps the
    // key: a failing store is not retried on every read of the day.
    return false;
  }
}
