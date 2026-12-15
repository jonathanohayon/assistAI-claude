// #708: the events left UNSCRUBBED by accounts deleted BEFORE #706. PURE (no
// DB, no env read): the scope, the per-row decision, the switch, the summary
// line, and the SQL candidate filter's jsonpath. The DB step is
// lib/events/orphan-scrub-run.ts, run once a day by the trial-cleanup cron.
//
// Until #706, deleting an account (lib/release-user.ts fullyDeleteUser) left
// its events with user_id NULL (events.user_id `onDelete: "set null"`) and
// their personal fields intact. Since #706 the deletion scrubs them at source
// (lib/events/scrub.ts). Legit user-less events also exist (system, cron,
// anonymous ones), so the linkage cannot tell them apart: the step is
// CONTENT-GATED. In scope (user_id NULL, created before the cutoff), a row
// changes only if it carries something personal:
//   - metadata: the SAME scrub as #706 (scrubEventMetadata); a row whose
//     metadata the scrub leaves equal is not a metadata change;
//   - message: blanked ONLY for a TENANT-class event (lib/event-classes.ts):
//     those messages embed names / numbers. Admin / system-class (and unknown)
//     names keep their message: it is a diagnostic, not a customer's text.
// A row with nothing to change is never rewritten.

import { isDeepStrictEqual } from "node:util";

import { eventClass, EVENT_CLASSES } from "@/lib/event-classes";
import { PERSONAL_KEY_RE, SCRUB_KEEP_STRING_KEYS, SCRUBBED_MESSAGE, scrubEventMetadata } from "@/lib/events/scrub";

/**
 * Rows created before this instant are in scope. #706 merged 2026-12-15T04:13Z;
 * once it is deployed every account deletion scrubs its events at source, so a
 * user-less row created after the deploy can only be a legit system / cron /
 * anonymous one (or one already scrubbed). The deploy time is confirmed by the
 * VP: before 2026-12-16T00:00Z.
 */
export const ORPHAN_EVENTS_CUTOFF = new Date("2026-12-16T00:00:00Z");

/** At most this many rows examined (count-only) or rewritten (write mode) per run. */
export const ORPHAN_EVENTS_SCRUB_CAP = 5000;

/**
 * The one UTC hour of the day the step runs in (the trial-cleanup cron is
 * hourly): one pass a day, an hour after the vox try's history purge
 * (lib/voice-try/purge.ts VOICE_TRY_HISTORY_HOUR_UTC = 3), so the two bounded
 * passes never share a run.
 */
export const ORPHAN_EVENTS_SCRUB_HOUR_UTC = 4;

/**
 * ORPHAN_EVENTS_SCRUB = on | (anything else). Exactly "on" writes; unset,
 * empty or anything else ("ON", " on", "true", "1") is COUNT-ONLY: the step
 * reads and reports, and writes nothing. Same rule as TRIAL_END_EMAIL
 * (lib/trial-end-email.ts parseTrialEndEmailSwitch).
 */
export type OrphanEventsScrubMode = "on" | "count";
export function parseOrphanEventsScrubSwitch(raw: string | null | undefined): OrphanEventsScrubMode {
  return raw === "on" ? "on" : "count";
}

export interface OrphanEventRow {
  userId: string | null;
  createdAt: Date;
  /** events.event (named so the event-name scanner never mistakes a read for a log call). */
  eventName: string;
  message: string;
  metadata: unknown;
}

/** In scope: no account, and created before the cutoff. */
export function isOrphanEventInScope(row: Pick<OrphanEventRow, "userId" | "createdAt">): boolean {
  return row.userId === null && row.createdAt.getTime() < ORPHAN_EVENTS_CUTOFF.getTime();
}

/** What changes in one row: null = nothing (out of scope, or nothing personal). */
export type OrphanEventChange = {
  /** The message becomes SCRUBBED_MESSAGE (a tenant-class event with a message). */
  blankMessage: boolean;
  /** The scrubbed metadata, or null when the scrub leaves it equal (kept as is). */
  metadata: Record<string, unknown> | null;
};

/** The pure decision: does this row change, and to what. */
export function decideOrphanEventScrub(row: OrphanEventRow): OrphanEventChange | null {
  if (!isOrphanEventInScope(row)) return null;
  const blankMessage = eventClass(row.eventName) === "tenant" && row.message !== SCRUBBED_MESSAGE;
  const scrubbed = scrubEventMetadata(isPlainObject(row.metadata) ? row.metadata : null);
  const metadataChanges = !isDeepStrictEqual(scrubbed, row.metadata);
  if (!blankMessage && !metadataChanges) return null;
  return { blankMessage, metadata: metadataChanges ? scrubbed : null };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Every name classified "tenant": their message is blanked (the prefix families are all admin). */
export const TENANT_EVENT_NAMES: readonly string[] = Object.keys(EVENT_CLASSES).filter((n) => EVENT_CLASSES[n] === "tenant");

// ─── The SQL candidate filter (lib/events/orphan-scrub-run.ts) ───────────
// The SAME rule as scrubEventMetadata, written as a jsonpath predicate, so the
// batch selects ONLY rows the scrub would change: once they are done, the
// selection is empty (no rescan of unchangeable rows). Built from the same
// constants (PERSONAL_KEY_RE, SCRUB_KEEP_STRING_KEYS), never a copy. A
// (key, value) pair of ANY object at any depth is "personal" when:
//   - its key matches PERSONAL_KEY_RE (case-insensitive), whatever the value;
//   - its value is null (the scrub drops it);
//   - its value is a string and its key is not an allow-listed id / code;
//   - its value is an array that is empty or holds anything but numbers;
//   - its value is an empty object (the scrub drops it).
// lax `.**` also walks into arrays: harmless, an array holding an object is
// already personal by the array rule. The root's own pairs are checked by a
// second path (`$.keyvalue()`), whether or not `.**` includes the root level.
// A non-object metadata is personal too (the scrub turns it into {}).

const assertPosixSafe = (s: string, what: string) => {
  if (!/^[A-Za-z0-9_|]+$/.test(s)) throw new Error(`${what} is not jsonpath-safe: ${s}`);
  return s;
};

const KEEP_KEYS_JSONPATH = [...SCRUB_KEEP_STRING_KEYS].map((k) => `@.key == "${assertPosixSafe(k, "keep key")}"`).join(" || ");

const BAD_PAIR_JSONPATH =
  `(@.key like_regex "${assertPosixSafe(PERSONAL_KEY_RE.source, "PERSONAL_KEY_RE")}" flag "i"` +
  ` || @.value.type() == "null"` +
  ` || (@.value.type() == "string" && !(${KEEP_KEYS_JSONPATH}))` +
  ` || (@.value.type() == "array" && (@.value.size() == 0 || exists(@.value[*] ? (@.type() != "number"))))` +
  ` || (@.value.type() == "object" && !exists(@.value.keyvalue())))`;

/** The root object's own pairs. */
export const ORPHAN_ROOT_PAIRS_JSONPATH = `lax $.keyvalue() ? ${BAD_PAIR_JSONPATH}`;
/** The pairs of every nested object. */
export const ORPHAN_NESTED_PAIRS_JSONPATH = `lax $.** ? (@.type() == "object").keyvalue() ? ${BAD_PAIR_JSONPATH}`;

// ─── The summary line ────────────────────────────────────────────────────

export type OrphanEventsScrubResult =
  | { state: "skipped" }
  | { state: "failed" }
  | { state: "counted"; examined: number; wouldChange: number }
  | { state: "scrubbed"; changed: number; remaining: number };

/** The cron summary's `orphanEvents` field: counts only, never an id. */
export function orphanEventsSummary(r: OrphanEventsScrubResult): string {
  switch (r.state) {
    case "counted":
      return `orphan events to scrub: ${r.examined} (would change ${r.wouldChange})`;
    case "scrubbed":
      return `orphan events scrubbed: ${r.changed} (remaining: ${r.remaining})`;
    default:
      return `orphan events: ${r.state}`;
  }
}
