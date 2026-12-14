// Production monitoring (SERVER-ONLY): worker heartbeat (its key states are
// stored; a refused key is alerted by /api/events), daily
// synthetic check + digest. Pure rules in lib/monitoring-rules.ts.

import { and, eq, gte, sql } from "drizzle-orm";

import { callEndDeps, collectCallEndDue, releaseHeldCallEndRecoveries } from "@/lib/agent/call-end-alert";
import { sendDailyReminders } from "@/lib/agent/daily-reminders";
import { collectToolOutcomeDue, releaseHeldToolOutcomeRecoveries, toolOutcomeDeps } from "@/lib/agent/tool-outcome-alert";
import { countEnabledLegacyBrains } from "@/lib/agent-brain";
import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { reportLogFailures } from "@/lib/log-failure-monitor";
import { realCallCountSql } from "@/lib/calls/is-test";
import { calls, events } from "@/lib/db/schema";
import { checkMigrationsApplied } from "@/lib/migration-monitor";
import {
  type WorkerHeartbeat,
  formatDigest,
  heartbeatProblem,
} from "@/lib/monitoring-rules";
import { deliverPendingRecoveries } from "@/lib/provider-refused-alert";
import { deliverStyleOpenedPendingRecovery } from "@/lib/voice/style-opened";
import { getSetting, setSetting } from "@/lib/settings";
import { checkTrialEmailKey } from "@/lib/trial-history";
import { notTryAccount } from "@/lib/voice-try/predicate";

const HEARTBEAT_SETTING = "worker_heartbeat";
const HOUR = 3600_000;

export async function recordHeartbeat(hb: Omit<WorkerHeartbeat, "at">): Promise<void> {
  await setSetting(HEARTBEAT_SETTING, JSON.stringify({ ...hb, at: Date.now() }));
}

export async function readHeartbeat(): Promise<WorkerHeartbeat | null> {
  try {
    const raw = await getSetting(HEARTBEAT_SETTING);
    return raw ? (JSON.parse(raw) as WorkerHeartbeat) : null;
  } catch {
    return null;
  }
}

export type MonitorTickDeps = {
  readHeartbeat: () => Promise<WorkerHeartbeat | null>;
  alert: typeof alertAdmins;
  /** Deferred « provider OK again » messages (quiet hours), lib/provider-refused-alert.ts. */
  deliverRecoveries: (now: number, alert: typeof alertAdmins) => Promise<number>;
  /**
   * The daily combined message (lib/agent/daily-reminders.ts): every due
   * reminder and 3-day close of the agent's tool reads / writes and of
   * call-end, in ONE message. Returns the parts sent.
   */
  dailyReminders: (now: number, alert: typeof alertAdmins) => Promise<number>;
  /**
   * The « OK again » held by quiet hours (or a failed send) of the agent's
   * tools and of call-end: released through their recovery collapse, then
   * the states cleared. Returns the recoveries released.
   */
  releaseHeldRecoveries: (now: number, alert: typeof alertAdmins) => Promise<number>;
};

const defaultTickDeps: MonitorTickDeps = {
  readHeartbeat,
  alert: alertAdmins,
  // Both deferred « OK again » kinds: the provider ones and the style switch's
  // « readable again » (lib/voice/style-opened.ts). Each never throws.
  deliverRecoveries: async (now, alert) =>
    (await deliverPendingRecoveries(now, { alert })) + (await deliverStyleOpenedPendingRecovery(now, { alert })),
  dailyReminders: (now, alert) =>
    sendDailyReminders(
      {
        sources: [(n) => collectToolOutcomeDue(toolOutcomeDeps, n), (n) => collectCallEndDue(callEndDeps, n)],
        send: alert,
      },
      now,
    ),
  releaseHeldRecoveries: async (now, alert) =>
    (await releaseHeldToolOutcomeRecoveries({ ...toolOutcomeDeps, alert }, now)) +
    (await releaseHeldCallEndRecoveries({ ...callEndDeps, alert }, now)),
};

/**
 * Every 5 min: worker alive + every journal migration applied. A rejected provider key is NOT alerted here: the
 * worker's heartbeat probe sends a `realtime_provider_refused` event and
 * /api/events raises the one « provider refused » alert for that incident
 * (lib/provider-refused-alert.ts). The heartbeat's `keys` state is still stored.
 * A « provider OK again » deferred by quiet hours goes out on the first tick
 * outside them.
 */
export async function runMonitorTick(now = Date.now(), deps: Partial<MonitorTickDeps> = {}) {
  const d = { ...defaultTickDeps, ...deps };
  const hb = await d.readHeartbeat();
  const problem = heartbeatProblem(hb, now);
  if (problem) {
    await d.alert({
      key: "worker_heartbeat_stale",
      subject: "Voice agent DOWN: no worker heartbeat",
      body: problem,
      dedupMs: HOUR,
      severity: "critical",
    });
  }
  // ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): a missing key, or
  // a key that is not the one the history was written with → ONE critical
  // alert a day each (deduped). Never throws.
  const trialKey = await checkTrialEmailKey();
  // Fail-open: never throws (lib/migration-monitor.ts).
  const migrations = await checkMigrationsApplied();
  // logEvent's swallowed events inserts (lib/log-failures.ts): ONE warning a
  // day per event name. Fail-open: never throws (lib/log-failure-monitor.ts).
  const logFailures = await reportLogFailures();
  // Fail-open: a failure here never stops the tick.
  const recoveriesSent = await d.deliverRecoveries(now, d.alert).catch(() => 0);
  // Never throws (fail-open inside); the catch only guards an injected one.
  // Held « OK again » first (a recovered account is never listed as failing either way).
  const heldRecoveries = await d.releaseHeldRecoveries(now, d.alert).catch(() => 0);
  const dailyReminders = await d.dailyReminders(now, d.alert).catch(() => 0);
  return { heartbeat: hb, problem, trialKey, migrationsNotApplied: migrations.notApplied, logFailures, recoveriesSent, heldRecoveries, dailyReminders };
}

async function synthetic(): Promise<{ config: number | "error"; greeting: number | "error" } | null> {
  const phone = process.env.MONITOR_TEST_PHONE?.trim();
  const appUrl = process.env.APP_URL?.trim();
  const secret = process.env.INTERNAL_SECRET;
  if (!phone || !appUrl || !secret) return null;
  const get = async (path: string): Promise<number | "error"> => {
    try {
      const res = await fetch(`${appUrl}${path}?phone=${encodeURIComponent(phone)}`, {
        headers: { "x-internal-secret": secret },
        signal: AbortSignal.timeout(10_000),
      });
      await res.arrayBuffer().catch(() => undefined);
      return res.status;
    } catch {
      return "error";
    }
  };
  return { config: await get("/api/agent/config"), greeting: await get("/api/agent/greeting-audio") };
}

/**
 * The founder digest's call figures since `since`: `n` counts the real calls
 * only (a test session is never a call), `secs` sums every row's seconds,
 * test sessions included (lib/calls/is-test.ts). One statement.
 */
export async function digestCallFigures(since: Date): Promise<{ n: number; secs: number } | undefined> {
  const [c] = await db
    .select({
      n: realCallCountSql(),
      secs: sql<number>`coalesce(sum(${calls.durationSeconds}),0)::int`,
    })
    .from(calls)
    // The vox try account's test sessions (#669) are not customers' minutes.
    .where(and(gte(calls.createdAt, since), notTryAccount(calls.userId)));
  return c;
}

/** Daily: synthetic check of the call path + digest to the founder. */
export async function runDailyDigest(now = Date.now()) {
  const since = new Date(now - 24 * HOUR);
  const c = await digestCallFigures(since);
  const [b] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(eq(events.event, "book_success"), gte(events.createdAt, since)));
  const topErrors = await db
    .select({ event: events.event, n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(eq(events.level, "error"), gte(events.createdAt, since)))
    .groupBy(events.event)
    .orderBy(sql`2 desc`)
    .limit(3);
  const errors = topErrors.reduce((a, t) => a + t.n, 0);
  const hb = await readHeartbeat();
  const syn = await synthetic();
  // A count only (never ids / urls); a read failure never blocks the digest.
  const legacyBrainEnabled = await countEnabledLegacyBrains().catch(() => 0);

  const text = formatDigest({
    calls: c?.n ?? 0,
    callSeconds: c?.secs ?? 0,
    bookings: b?.n ?? 0,
    errors,
    topErrors,
    heartbeatAgeMin: hb ? Math.round((now - hb.at) / 60_000) : null,
    synthetic: syn,
    legacyBrainEnabled,
  });
  const synOk = !syn || (syn.config === 200 && (syn.greeting === 200 || syn.greeting === 204));
  if (!synOk) {
    await alertAdmins({
      key: "synthetic_check_failed",
      subject: "Synthetic check FAILED: the call path is broken",
      body: text,
      dedupMs: 12 * HOUR,
      severity: "critical",
    });
  }
  // The digest itself: one per day (dedup 20 h), a warning (respects quiet hours).
  await alertAdmins({
    key: "daily_digest",
    subject: "Daily digest",
    body: text,
    dedupMs: 20 * HOUR,
    severity: "warning",
  });
  return { text, synthetic: syn };
}
