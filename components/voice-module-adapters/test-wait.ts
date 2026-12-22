// A test refused by a limit: which one, and when a new test can start, as the card words it
// (components/voice-module/test-messages.ts). Pure: the clock and the zone are given.
import type { VoiceTestWait } from "../voice-module/test-messages";

/** The route's `limit` (lib/live-test/voice-test.ts) → the card's. Anything else = not known. */
const LIMITS: Readonly<Record<string, VoiceTestWait["limit"]>> = { hour: "hour", day: "day", agent: "recent", global: "busy" };

function format(at: number, timeZone: string | undefined, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { ...options, timeZone }).format(at);
  } catch {
    // An unknown zone: the browser's.
    return new Intl.DateTimeFormat("en-CA", options).format(at);
  }
}

const day = (at: number, zone?: string) => format(at, zone, { year: "numeric", month: "2-digit", day: "2-digit" });

/** null = the limit or the time is not known. The time is rounded UP to the minute: at that time, it works. */
export function testWait(limit: unknown, retryAfterSec: number | null, now: number, timeZone?: string): VoiceTestWait | null {
  const known = typeof limit === "string" && Object.hasOwn(LIMITS, limit) ? LIMITS[limit] : null;
  if (!known || retryAfterSec === null || !(retryAfterSec > 0)) return null;
  if (known !== "day") return { limit: known };
  const at = Math.ceil((now + retryAfterSec * 1000) / 60_000) * 60_000;
  return {
    limit: known,
    clock: {
      day: day(at, timeZone) === day(now, timeZone) ? "today" : "tomorrow",
      time: format(at, timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    },
  };
}
