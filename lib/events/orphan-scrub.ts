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
//   - message: blanked for a TENANT-class name (those messages embed names /
//     numbers) AND for an UNCLASSIFIED name (lib/event-classes.ts
//     isClassifiedEventName false: unknown to the table and the admin prefix
//     families, or the worker intake wrapper). Only a name a known ADMIN
//     class vouches for keeps its message (a diagnostic). Why (VP/PM 15/12):
//     #706's allow-list principle; these rows belong to deleted accounts, so
//     the default is erase. Ids / codes / numbers stay (metadata scrub as is).
// A row with nothing to change is never rewritten.
//
// AUDIT names (lib/events/audit-events.ts, VP 17/12) are decided by NAME,
// whatever their class, by their own keep spec instead: message → the code,
// metadata → the spec's keys (an older row's free text / e-mail goes, the
// proof stays). The SQL candidate filter applies the SAME spec (built from
// the same list: AUDIT_KEEP_SPEC below).

import { isDeepStrictEqual } from "node:util";

import { ADMIN_EVENT_PREFIXES, eventClass, EVENT_CLASSES, isClassifiedEventName } from "@/lib/event-classes";
import { AUDIT_EVENT_NAMES, AUDIT_EVENTS, AUDIT_SAFE_STRING_SOURCE, isAuditEvent, scrubAuditEvent } from "@/lib/events/audit-events";
import { PERSONAL_KEY_RE, SCRUB_KEEP_STRING_KEYS, SCRUBBED_MESSAGE, scrubEventMetadata } from "@/lib/events/scrub";

/**
 * Rows created STRICTLY before this instant are in scope: the #706 deploy.
 * The VP read the deployed builds live (MEASURED, not inferred): 6485f372 at
 * 2026-12-15T04:13:45Z and 6afd00f7 at 04:13:50Z; the cutoff is the next
 * whole minute, 04:14:00Z. From then on every account deletion scrubs its
 * events at source, so a user-less row created at or after it is a legit
 * system / cron / anonymous one (or one already scrubbed): a later cutoff
 * would scrub events that were never orphans.
 */
export const ORPHAN_EVENTS_CUTOFF = new Date("2026-12-15T04:14:00Z");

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
  /** The message becomes SCRUBBED_MESSAGE (a non-empty message under a name whose message is not kept). */
  blankMessage: boolean;
  /** The new message when it changes (SCRUBBED_MESSAGE, or an audit row's code), else null (kept as is). */
  message: string | null;
  /** The row's name is unclassified (counted apart in the summary: U). */
  unclassified: boolean;
  /** The scrubbed metadata, or null when the scrub leaves it equal (kept as is). */
  metadata: Record<string, unknown> | null;
};

/** The pure decision: does this row change, and to what. */
export function decideOrphanEventScrub(row: OrphanEventRow): OrphanEventChange | null {
  if (!isOrphanEventInScope(row)) return null;
  if (isAuditEvent(row.eventName)) {
    // An audit name: its own keep spec (never blanked, never the generic scrub).
    const a = scrubAuditEvent(row.eventName, row.metadata);
    const messageChanges = row.message !== a.message;
    const metaChanges = !isDeepStrictEqual(a.metadata, row.metadata);
    if (!messageChanges && !metaChanges) return null;
    return { blankMessage: false, message: messageChanges ? a.message : null, metadata: metaChanges ? a.metadata : null, unclassified: false };
  }
  const blankMessage = !orphanMessageKept(row.eventName) && row.message !== SCRUBBED_MESSAGE;
  const scrubbed = scrubEventMetadata(isPlainObject(row.metadata) ? row.metadata : null);
  const metadataChanges = !isDeepStrictEqual(scrubbed, row.metadata);
  if (!blankMessage && !metadataChanges) return null;
  return { blankMessage, message: blankMessage ? SCRUBBED_MESSAGE : null, metadata: metadataChanges ? scrubbed : null, unclassified: !isClassifiedEventName(row.eventName) };
}

/** A message is kept only under a CLASSIFIED name of the admin class; tenant and unclassified names lose it. */
export function orphanMessageKept(name: string): boolean {
  return isClassifiedEventName(name) && eventClass(name) === "admin";
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * The SQL side of orphanMessageKept, as lists DERIVED from lib/event-classes.ts
 * (never a hand list), in eventClass's order: the table first, then the admin
 * prefix families for a name the table does not hold. A message is kept iff
 *   name IN keptTableNames  OR  (name NOT IN tableNames AND name starts with a prefix).
 * keptTableNames = the table's admin names that are classified (so not the
 * intake wrapper). orphanMessageKeptByLists is the same rule in JS: a unit
 * test compares it with orphanMessageKept over every table name.
 */
export const ORPHAN_MESSAGE_KEPT_LISTS = {
  /** AUDIT names: decided by their own spec (AUDIT_KEEP_SPEC), never by the generic rule. */
  auditNames: AUDIT_EVENT_NAMES as readonly string[],
  tableNames: Object.keys(EVENT_CLASSES) as readonly string[],
  keptTableNames: Object.keys(EVENT_CLASSES).filter((n) => orphanMessageKept(n)) as readonly string[],
  prefixes: ADMIN_EVENT_PREFIXES as readonly string[],
};
export function orphanMessageKeptByLists(name: string, lists = ORPHAN_MESSAGE_KEPT_LISTS): boolean {
  return lists.keptTableNames.includes(name) || (!lists.tableNames.includes(name) && lists.prefixes.some((p) => name.startsWith(p)));
}

/**
 * The audit keep spec as the SQL filter reads it: name → kept keys, from
 * lib/events/audit-events.ts (never a hand copy). A unit test pins it equal
 * to AUDIT_EVENTS and checks the rendered SQL carries every name and key.
 */
export const AUDIT_KEEP_SPEC: ReadonlyArray<{ name: string; keep: readonly string[] }> = AUDIT_EVENT_NAMES.map((name) => ({
  name,
  keep: AUDIT_EVENTS[name].keep as readonly string[],
}));

/**
 * SQL side of an audit row's VALUES rule (scrubAuditEvent keepValue): a
 * top-level value the spec would drop (an object; a string not
 * AUDIT_SAFE_STRING; an array holding an object, an array or an unsafe
 * string). Keys outside the spec are tested apart (metadata - keep[]).
 */
const SAFE_RE_JSONPATH = (() => {
  if (!/^[\^$A-Za-z0-9_.:=\-[\]{},]+$/.test(AUDIT_SAFE_STRING_SOURCE)) throw new Error("AUDIT_SAFE_STRING_SOURCE is not jsonpath-safe");
  return AUDIT_SAFE_STRING_SOURCE;
})();
export const AUDIT_BAD_VALUE_JSONPATH =
  `lax $.keyvalue() ? (@.value.type() == "object"` +
  ` || (@.value.type() == "string" && !(@.value like_regex "${SAFE_RE_JSONPATH}"))` +
  ` || (@.value.type() == "array" && exists(@.value[*] ? (@.type() == "object" || @.type() == "array" || (@.type() == "string" && !(@ like_regex "${SAFE_RE_JSONPATH}"))))))`;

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
  | {
      state: "counted";
      /** In-scope rows the decision read (up to the cap): a SAMPLE when it equals the cap. */
      examined: number;
      wouldChange: number;
      unclassified: number;
      /** ALL in-scope candidate rows (the SQL candidate filter's count(*), write mode's `remaining` query). */
      total: number;
      /** The event names of the rows counted in `unclassified` (names only). */
      unclassifiedNames: readonly string[];
    }
  | { state: "scrubbed"; changed: number; unclassified: number; remaining: number; unclassifiedNames: readonly string[] };

/** At most this many unclassified names in the line; the rest is "(+k more)". */
export const ORPHAN_UNCLASSIFIED_NAMES_SHOWN = 20;
const SAFE_NAME = /^[A-Za-z0-9_.:-]{1,64}$/;

/**
 * The unclassified names as the line shows them: each sanitized (only
 * [A-Za-z0-9_.:-], at most 64 chars, else "[unnamed]"), distinct, sorted,
 * at most ORPHAN_UNCLASSIFIED_NAMES_SHOWN then "(+k more)". "" when none.
 */
export function unclassifiedNamesPart(names: readonly string[]): string {
  const clean = [...new Set(names.map((n) => (SAFE_NAME.test(n) ? n : "[unnamed]")))].sort();
  if (clean.length === 0) return "";
  const shown = clean.slice(0, ORPHAN_UNCLASSIFIED_NAMES_SHOWN).join(", ");
  const more = clean.length - ORPHAN_UNCLASSIFIED_NAMES_SHOWN;
  return ` [${shown}${more > 0 ? ` (+${more} more)` : ""}]`;
}

/** Daily passes a full scrub takes at the cap. */
export function orphanScrubPasses(total: number, cap = ORPHAN_EVENTS_SCRUB_CAP): number {
  return Math.ceil(total / cap);
}

/** The cron summary's `orphanEvents` field: counts and event names only, never an id or a payload. */
export function orphanEventsSummary(r: OrphanEventsScrubResult): string {
  switch (r.state) {
    case "counted": {
      // The sample note only when the sample was cut at the cap (then M / U describe those rows only).
      const sample = r.examined >= ORPHAN_EVENTS_SCRUB_CAP ? `examined ${r.examined} = the cap, ` : "";
      const p = orphanScrubPasses(r.total);
      return (
        `orphan events to scrub: ${r.total} in scope (${sample}would change ${r.wouldChange}${sample ? " of them" : ""}, ` +
        `of which unclassified: ${r.unclassified}${unclassifiedNamesPart(r.unclassifiedNames)}; ~${p} daily pass${p === 1 ? "" : "es"} at ${ORPHAN_EVENTS_SCRUB_CAP}/run)`
      );
    }
    case "scrubbed":
      return `orphan events scrubbed: ${r.changed} (of which unclassified: ${r.unclassified}${unclassifiedNamesPart(r.unclassifiedNames)}; remaining: ${r.remaining})`;
    default:
      return `orphan events: ${r.state}`;
  }
}
