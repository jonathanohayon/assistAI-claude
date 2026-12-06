// In-process count of the events inserts logEvent swallowed (lib/logger.ts).
// Keyed by EVENT NAME only: no payload, message or user id is ever kept.
// The monitor cron (lib/log-failure-monitor.ts) takes the counts every 5 min
// and warns the admins. Import-free on purpose: lib/logger.ts imports it.
//
// LIMITS: the counter lives in ONE server process. A restart loses the counts
// not reported yet; with several web replicas, each counts its own and the
// cron reports whichever replica it reaches. The 5-min cadence bounds the loss.

/** At most this many distinct event names; any further name goes to OTHER_BUCKET. */
export const MAX_DISTINCT_EVENTS = 50;
export const OTHER_BUCKET = "_other";
const MAX_NAME_LENGTH = 100;

let counts = new Map<string, number>();

/** Counts one swallowed insert failure for `event`. Never throws. */
export function recordLogFailure(event: unknown): void {
  try {
    let name = typeof event === "string" && event.length > 0 ? event.slice(0, MAX_NAME_LENGTH) : OTHER_BUCKET;
    if (!counts.has(name) && name !== OTHER_BUCKET && counts.size >= MAX_DISTINCT_EVENTS) {
      name = OTHER_BUCKET;
    }
    counts.set(name, (counts.get(name) ?? 0) + 1);
  } catch {
    // A counter must never break the logger.
  }
}

/** The counts since the last take, then resets them. Never throws. */
export function takeLogFailures(): Record<string, number> {
  try {
    const out: Record<string, number> = {};
    for (const [k, v] of counts) out[k] = v;
    counts = new Map();
    return out;
  } catch {
    return {};
  }
}

/** True when at least one failure is waiting to be reported. */
export function hasLogFailures(): boolean {
  return counts.size > 0;
}
