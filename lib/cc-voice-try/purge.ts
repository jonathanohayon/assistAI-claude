// The demo voice try's cleanup, run by the trial-cleanup cron (hourly).
// SERVER-ONLY. Three steps, each fail-safe (a failure is one admin event, ids /
// error class only) and bounded:
//   1. the sessions' events older than CC_TRY_EVENT_DAYS, at most
//      CC_TRY_PURGE_BATCH a run (index: user_id, event, created_at);
//   2. the connection timings of the rooms we started, which carry no origin;
//   3. the ledgers, pruned to their own windows: a visitor's keyed hash leaves
//      at most one cron period after its window, even if nobody tries again.
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";

import { callIdOfRoom } from "@/lib/call-id";
import { CC_TRY_EVENT_DAYS, CC_TRY_LIMITS } from "@/lib/cc-voice-try/policy";
import { ccTryStartedRooms } from "@/lib/cc-voice-try/started";
import { db } from "@/lib/db";
import { appSettings, events } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { parseRateLimitLedger, type RateLimitLedger } from "@/lib/rate-limit-db-core";
import { pruneLedger } from "@/lib/voice-try/purge";

export const CC_TRY_PURGE_BATCH = 5000;

/** Step 1: the number of events deleted. */
export async function purgeCcTryEvents(now: Date): Promise<number> {
  const before = new Date(now.getTime() - CC_TRY_EVENT_DAYS * 24 * 60 * 60 * 1000);
  const old = db
    .select({ id: events.id })
    .from(events)
    .where(and(isNull(events.userId), inArray(events.event, ["cc_voice_try_event", "cc_voice_try_usage_unsorted"]), lt(events.createdAt, before)))
    .limit(CC_TRY_PURGE_BATCH);
  return (await db.delete(events).where(inArray(events.id, old)).returning({ id: events.id })).length;
}

/** Step 2: the number of connection timings deleted. */
export async function purgeCcTryTimings(now: Date): Promise<number> {
  const calls = (await ccTryStartedRooms()).map(({ room }) => callIdOfRoom(room));
  if (calls.length === 0) return 0;
  // The started rooms are kept a day: two days back covers them all.
  const recent = new Date(now.getTime() - 2 * CC_TRY_LIMITS.started.windowMs);
  const timings = and(isNull(events.userId), eq(events.event, "connect_phases"), gt(events.createdAt, recent), inArray(sql`${events.metadata}->>'callId'`, calls));
  return (await db.delete(events).where(timings).returning({ id: events.id })).length;
}

const size = (l: RateLimitLedger) => Object.values(l).reduce((n, times) => n + times.length, 0);

/** Step 3: the number of entries dropped. */
export async function pruneCcTryLedgers(now: Date): Promise<number> {
  let dropped = 0;
  for (const { bucket, windowMs } of Object.values(CC_TRY_LIMITS)) {
    const mine = eq(appSettings.key, `rate_limit:${bucket}`);
    dropped += await db.transaction(async (tx) => {
      const [row] = await tx.select({ value: appSettings.value }).from(appSettings).where(mine).for("update");
      if (!row) return 0;
      const ledger = parseRateLimitLedger(row.value);
      const next = pruneLedger(ledger, now.getTime(), windowMs);
      const gone = size(ledger) - size(next);
      if (gone > 0) await tx.update(appSettings).set({ value: JSON.stringify(next), updatedAt: sql`now()` }).where(mine);
      return gone;
    });
  }
  return dropped;
}

type Step = "events" | "timings" | "ledgers";
export interface CcTryCleanupDeps {
  events(now: Date): Promise<number>;
  timings(now: Date): Promise<number>;
  ledgers(now: Date): Promise<number>;
  failed(step: Step, e: unknown): Promise<void>;
}

const REAL: CcTryCleanupDeps = {
  events: purgeCcTryEvents,
  timings: purgeCcTryTimings,
  ledgers: pruneCcTryLedgers,
  failed: (step, e) =>
    logEvent({
      source: "web",
      level: "error",
      event: "cc_voice_try_purge_failed",
      message: "Demo voice try: a cleanup step failed",
      metadata: { step, errorClass: e instanceof Error && /^[A-Za-z]{1,64}$/.test(e.name) ? e.name : "unknown" },
    }),
};

export type CcTryCleanupResult = { events: number; ledgerEntries: number; failed: number };

/** Every step. Never throws. */
export async function ccTryCleanupSafely(now: Date, deps: CcTryCleanupDeps = REAL): Promise<CcTryCleanupResult> {
  let failed = 0;
  const step = async (name: Step) => {
    try {
      return await deps[name](now);
    } catch (e) {
      failed++;
      await deps.failed(name, e).catch(() => {});
      return 0;
    }
  };
  const deleted = (await step("events")) + (await step("timings"));
  const ledgerEntries = await step("ledgers");
  return { events: deleted, ledgerEntries, failed };
}
