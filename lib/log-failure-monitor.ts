// The monitor cron's report of the events inserts logEvent swallowed
// (lib/log-failures.ts): ONE warning admin alert per event name per UTC day,
// naming the event and the count, never a payload or a user id.
// Fail-open: never throws (the monitor tick goes on).

import { alertAdmins } from "@/lib/alerts";
import { hasLogFailures, takeLogFailures } from "@/lib/log-failures";
import { shouldDeliver } from "@/lib/monitoring-rules";

const DAY = 24 * 3600_000;

export type LogFailureMonitorDeps = {
  now: () => number;
  alert: typeof alertAdmins;
};

const REAL_DEPS: Readonly<LogFailureMonitorDeps> = Object.freeze({
  now: () => Date.now(),
  alert: (args: Parameters<typeof alertAdmins>[0]) => alertAdmins(args),
});

let overrides: Partial<LogFailureMonitorDeps> | null = null;

/** Test seam: override some deps (null = reset). Throws in production. */
export function setLogFailureMonitorDepsForTests(partial: Partial<LogFailureMonitorDeps> | null): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("setLogFailureMonitorDepsForTests is a test seam: refused in production");
  }
  overrides = partial ? { ...partial } : null;
}

/** The alert dedup key: one per event name per UTC day. */
export function logFailureAlertKey(event: string, now: number): string {
  return `log_insert_failed:${event}:${new Date(now).toISOString().slice(0, 10)}`;
}

/** The alert body: the event name and the count only. */
export function logFailureAlertBody(event: string, n: number): string {
  return (
    `${n} events "${event}" could not be stored in the last period.\n` +
    'Check the server logs for "[logger] failed" to see the event and the database error code.'
  );
}

/**
 * Takes the swallowed-insert counts and warns once a day per event name.
 * During quiet hours (a warning would not be delivered) the counts are kept
 * for the first tick after 07:00. Returns the counts taken.
 */
export async function reportLogFailures(): Promise<Record<string, number>> {
  const deps: LogFailureMonitorDeps = overrides ? { ...REAL_DEPS, ...overrides } : REAL_DEPS;
  try {
    if (!hasLogFailures()) return {};
    const now = deps.now();
    if (!shouldDeliver("warning", new Date(now))) return {};
    const taken = takeLogFailures();
    for (const [event, n] of Object.entries(taken)) {
      if (!(n > 0)) continue;
      try {
        await deps.alert({
          key: logFailureAlertKey(event, now),
          subject: `Events not stored: "${event}"`,
          body: logFailureAlertBody(event, n),
          dedupMs: DAY,
          severity: "warning",
        });
      } catch (e) {
        console.error("[monitor] log failure alert failed:", (e as Error).message);
      }
    }
    return taken;
  } catch (e) {
    console.error("[monitor] log failure report failed:", (e as Error).message);
    return {};
  }
}
