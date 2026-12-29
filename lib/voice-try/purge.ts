// The vox real-voice try's cleanup (issue #669), run by the EXISTING
// trial-cleanup cron (app/api/cron/trial-cleanup/route.ts; prod: an HOURLY
// Railway cron, `0 * * * *`), no cron of its own. SERVER-ONLY. CHEAP: one
// bounded statement per table / ledger row, never a scan of every account.
// Two steps, each FAIL-SAFE (never throws into the cron: a failure is one
// admin event `voice_try_purge_failed`, ids / error class only):
//
//   1. the try account's history: its TEST calls rows and its events older
//      than VOICE_TRY_HISTORY_DAYS (30). The predicate is the FIXED account id
//      (+ is_test for calls): never another account's row. Each DELETE is
//      bounded (VOICE_TRY_PURGE_BATCH rows). calls has NO index on user_id,
//      so this step runs in ONE hour of the day only (VOICE_TRY_HISTORY_HOUR_UTC):
//      one bounded pass a day, not 24; a 30-day retention does not need more.
//   2. the try's limiter ledgers (app_settings "rate_limit:voice_try_ip",
//      "rate_limit:voice_try_active", "rate_limit:voice_try_global",
//      "rate_limit:voice_try_places", "rate_limit:voice_try_started"): every
//      entry older than its bucket's window is dropped, as the limiter itself
//      does at its next write (lib/rate-limit-db-core.ts decideRateLimit). So
//      a visitor's keyed hash never outlives the window + one cron period
//      (VOICE_TRY_IP_HASH_MAX_HOURS) even if nobody tries again. Other
//      buckets are never read.

import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { calls, events } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { parseRateLimitLedger, type RateLimitLedger } from "@/lib/rate-limit-db-core";
import { TRY_ACCOUNT_ID } from "@/lib/voice-try/ids";
import { voiceTryLimits } from "@/lib/voice-try/handler";
import { VOICE_TRY_BUCKETS, VOICE_TRY_HISTORY_DAYS, VOICE_TRY_STARTED_KEEP_MS } from "@/lib/voice-try/policy";

/** At most this many rows per table per run (a backlog drains over the next days). */
export const VOICE_TRY_PURGE_BATCH = 5000;
/** The one UTC hour of the day the history step runs in (the hourly cron runs it once a day). */
export const VOICE_TRY_HISTORY_HOUR_UTC = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

/** The ledger without the entries older than `windowMs` at `nowMs` (pure). */
export function pruneLedger(ledger: RateLimitLedger, nowMs: number, windowMs: number): RateLimitLedger {
  const next: RateLimitLedger = {};
  for (const [k, list] of Object.entries(ledger)) {
    const kept = list.filter((t) => nowMs - t < windowMs);
    if (kept.length) next[k] = kept;
  }
  return next;
}

/** Step 1. Returns the deleted counts. Throws on a DB error (the caller reports it). */
export async function purgeTryHistory(now: Date): Promise<{ calls: number; events: number }> {
  const before = new Date(now.getTime() - VOICE_TRY_HISTORY_DAYS * DAY_MS);
  // Bounded: at most VOICE_TRY_PURGE_BATCH rows per statement.
  const c = await db
    .delete(calls)
    .where(
      inArray(
        calls.id,
        db
          .select({ id: calls.id })
          .from(calls)
          .where(and(eq(calls.userId, TRY_ACCOUNT_ID), eq(calls.isTest, true), lt(calls.createdAt, before)))
          .limit(VOICE_TRY_PURGE_BATCH),
      ),
    )
    .returning({ id: calls.id });
  // events (user_id, event, created_at) is indexed: the account's rows only.
  const e = await db
    .delete(events)
    .where(
      inArray(
        events.id,
        db
          .select({ id: events.id })
          .from(events)
          .where(and(eq(events.userId, TRY_ACCOUNT_ID), lt(events.createdAt, before)))
          .limit(VOICE_TRY_PURGE_BATCH),
      ),
    )
    .returning({ id: events.id });
  return { calls: c.length, events: e.length };
}

/** Step 2. Returns the number of entries dropped. Throws on a DB error (the caller reports it). */
export async function pruneTryLedgers(now: Date, env: Record<string, string | undefined> = process.env): Promise<number> {
  const limits = voiceTryLimits(env);
  let dropped = 0;
  const started = { bucket: VOICE_TRY_BUCKETS.started, windowMs: VOICE_TRY_STARTED_KEEP_MS };
  for (const limit of [limits.visitor, limits.active, limits.places, limits.global, started]) {
    const key = `rate_limit:${limit.bucket}`;
    dropped += await db.transaction(async (tx) => {
      const [row] = rowsOf((await tx.execute(sql`SELECT value FROM app_settings WHERE key = ${key} FOR UPDATE`)) as Rows) as { value: string }[];
      if (!row) return 0;
      const ledger = parseRateLimitLedger(row.value);
      const next = pruneLedger(ledger, now.getTime(), limit.windowMs);
      const count = (l: RateLimitLedger) => Object.values(l).reduce((n, list) => n + list.length, 0);
      const gone = count(ledger) - count(next);
      if (gone > 0) await tx.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(next)}, updated_at = now() WHERE key = ${key}`);
      return gone;
    });
  }
  return dropped;
}

export interface VoiceTryCleanupDeps {
  history(now: Date): Promise<{ calls: number; events: number }>;
  ledgers(now: Date): Promise<number>;
  report(step: "history" | "ledgers" | "run", e: unknown): Promise<void>;
}

const errorClass = (e: unknown) => (e instanceof Error && /^[A-Za-z]{1,64}$/.test(e.name) ? e.name : "unknown");

export const VOICE_TRY_CLEANUP_DEPS: VoiceTryCleanupDeps = {
  history: purgeTryHistory,
  ledgers: (now) => pruneTryLedgers(now),
  report: (step, e) =>
    logEvent({
      source: "web",
      level: "error",
      event: "voice_try_purge_failed",
      message: "Voice try: the cleanup step failed",
      // The step and the error class only: no data, no message text.
      metadata: { step, errorClass: errorClass(e) },
    }),
};

/** The counts, plus what each step did this run: the history step runs in its one UTC hour only. */
export type VoiceTryCleanupResult = {
  calls: number;
  events: number;
  ledgerEntries: number;
  failed: number;
  history: "ran" | "skipped" | "failed";
  ledgers: "ran" | "failed";
};

/** Both steps, each fail-safe (the history step in its hour only). Never throws. */
export async function runVoiceTryCleanup(now: Date, deps: VoiceTryCleanupDeps = VOICE_TRY_CLEANUP_DEPS): Promise<VoiceTryCleanupResult> {
  const out: VoiceTryCleanupResult = { calls: 0, events: 0, ledgerEntries: 0, failed: 0, history: "skipped", ledgers: "ran" };
  if (now.getUTCHours() === VOICE_TRY_HISTORY_HOUR_UTC) {
    try {
      const h = await deps.history(now);
      out.calls = h.calls;
      out.events = h.events;
      out.history = "ran";
    } catch (e) {
      out.failed++;
      out.history = "failed";
      await deps.report("history", e).catch(() => {});
    }
  }
  try {
    out.ledgerEntries = await deps.ledgers(now);
  } catch (e) {
    out.failed++;
    out.ledgers = "failed";
    await deps.report("ledgers", e).catch(() => {});
  }
  return out;
}

/**
 * The two fields trial-cleanup's summary (its JSON answer, the cron's log
 * line) always carries (#689): counts only, never an id. A count is a number
 * only when its step ran: the history step outside its hour is "skipped", a
 * failed step is "failed" (its voice_try_purge_failed event says why); never
 * a faked 0.
 */
export function voiceTrySummary(r: VoiceTryCleanupResult): { tryRowsPurged: number | "skipped" | "failed"; ledgerPruned: number | "failed" } {
  return {
    tryRowsPurged: r.history === "ran" ? r.calls + r.events : r.history,
    ledgerPruned: r.ledgers === "ran" ? r.ledgerEntries : "failed",
  };
}

/**
 * What trial-cleanup calls (Phase 4). `run` is the one seam (a test swaps it
 * to prove the cron survives anything); the wrapper catches even a throw of
 * the run itself, reports it and answers a result: the hourly cron never
 * fails because of the try's cleanup.
 */
export const voiceTryCleanupHook: { run: (now: Date) => Promise<VoiceTryCleanupResult> } = { run: (now) => runVoiceTryCleanup(now) };

export async function voiceTryCleanupSafely(now: Date): Promise<VoiceTryCleanupResult> {
  try {
    return await voiceTryCleanupHook.run(now);
  } catch (e) {
    await VOICE_TRY_CLEANUP_DEPS.report("run", e).catch(() => {});
    // The run itself threw: neither step is known to have run.
    return { calls: 0, events: 0, ledgerEntries: 0, failed: 1, history: "failed", ledgers: "failed" };
  }
}
