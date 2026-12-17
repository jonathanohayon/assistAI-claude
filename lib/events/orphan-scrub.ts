// #708: the events left UNSCRUBBED by accounts deleted BEFORE #706. PURE (no
// DB, no env read): the scope, the per-row decision, the switch, the summary
// line, the SQL candidate filter's jsonpath, and the write mode's pass loop
// (keyset paging + budget, over injected DB operations). The DB step is
// lib/events/orphan-scrub-run.ts, run by the hourly trial-cleanup cron: WRITE
// mode every hour, COUNT-ONLY mode in one UTC hour of the day.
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

/**
 * Scope B's upper bound (strict <): VP VERBATIM « CUTOFF2 = 2026-12-17T05:20:00Z ».
 * Deliberately a few minutes AFTER the VP's own observation of #818's
 * deployment (from #818 on, a tenant-class event written without an account
 * is stripped at write: lib/logger.ts accountlessViolation): a later bound
 * is the safe side (a row written just after #818 is already clean, so
 * including it changes nothing; an earlier bound could miss a dirty one).
 */
export const ORPHAN_EVENTS_CUTOFF2 = new Date("2026-12-17T05:20:00Z");

/** Scope T's one name (VP: ONLY tenant_deleted, not the other admin audit rows). */
export const TENANT_DELETED_EVENT = "tenant_deleted";

/** A: user-less before CUTOFF; B: user-less tenant / unclassified in [CUTOFF, CUTOFF2); T: tenant_deleted of the old shape. */
export type OrphanScope = "A" | "B" | "T";
/** The order a write run takes them in (the shared budget goes to A first). */
export const ORPHAN_SCOPES: readonly OrphanScope[] = ["A", "B", "T"];

/** Each scope's name in the lines. */
export const ORPHAN_SCOPE_LABELS: Readonly<Record<OrphanScope, string>> = {
  A: `scope A (user-less, before ${ORPHAN_EVENTS_CUTOFF.toISOString()})`,
  B: `scope B (user-less tenant / unclassified, ${ORPHAN_EVENTS_CUTOFF.toISOString()} to before ${ORPHAN_EVENTS_CUTOFF2.toISOString()})`,
  T: `${TENANT_DELETED_EVENT} (old shape)`,
};

/**
 * The « drained » marker's app_settings key (key / value rows, no migration).
 * The scope is CLOSED (created_at < a past cutoff; a later deletion is
 * scrubbed at source since #706), so once a write run finds no candidate the
 * hourly write runs read this ONE primary-key row instead of the events. The
 * key ENCODES the cutoff it vouches for: a later scope with another cutoff
 * reads another key and never inherits it. Value: the ISO time it was recorded.
 */
export function orphanScrubDrainedKey(cutoff: Date = ORPHAN_EVENTS_CUTOFF): string {
  return `orphan_events_scrub_drained:${cutoff.toISOString()}`;
}

/**
 * Each scope's OWN marker (B drains apart from A): A keeps the key above
 * (unchanged); B's key encodes both its bounds; T's (closed by SHAPE: every
 * tenant_deleted written since #840 is already of the spec's shape) encodes
 * the keep spec it vouches for, so a changed spec reads another key.
 */
export function orphanScopeDrainedKey(scope: OrphanScope): string {
  switch (scope) {
    case "A":
      return orphanScrubDrainedKey(ORPHAN_EVENTS_CUTOFF);
    case "B":
      return `orphan_events_scrub_drained:B:${ORPHAN_EVENTS_CUTOFF.toISOString()}..${ORPHAN_EVENTS_CUTOFF2.toISOString()}`;
    case "T":
      return `orphan_events_scrub_drained:${TENANT_DELETED_EVENT}:${(AUDIT_EVENTS[TENANT_DELETED_EVENT].keep as readonly string[]).join(",")}`;
  }
}

/** At most this many rows examined (count-only, one per run) or selected per PASS (write mode). */
export const ORPHAN_EVENTS_SCRUB_CAP = 5000;

/**
 * COUNT-ONLY's one UTC hour of the day (the trial-cleanup cron is hourly): one
 * count line a day, an hour after the vox try's history purge
 * (lib/voice-try/purge.ts VOICE_TRY_HISTORY_HOUR_UTC = 3). WRITE mode ignores
 * it: it runs EVERY hour (VP 17/12), so at 03 UTC it shares the run with the
 * purge (the route budget below accounts for that).
 */
export const ORPHAN_EVENTS_SCRUB_HOUR_UTC = 4;

/** Write mode: at most this many passes (of ORPHAN_EVENTS_SCRUB_CAP rows each) per run. */
export const ORPHAN_EVENTS_SCRUB_MAX_PASSES = 12;
/** Write mode: no new pass starts once the run's own passes have taken this long. */
export const ORPHAN_EVENTS_SCRUB_BUDGET_MS = 45_000;
/**
 * Write mode: no new pass starts once the ROUTE (from its own start: the trial
 * and try phases run first) has run this long. The prod trigger is
 * `curl -m 120`, never restarted: a run cut there is not retried before the
 * next hour, so the run stays well inside it.
 */
export const ORPHAN_EVENTS_ROUTE_BUDGET_MS = 60_000;
/** Write mode: at most this many rows per UPDATE statement (one autocommit statement each). */
export const ORPHAN_EVENTS_UPDATE_CHUNK = 500;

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

/** Does the step run in this cron run? WRITE: every hour. COUNT-ONLY: its one hour only. */
export function orphanScrubRunsAt(mode: OrphanEventsScrubMode, now: Date): boolean {
  return mode === "on" || now.getUTCHours() === ORPHAN_EVENTS_SCRUB_HOUR_UTC;
}

export interface OrphanEventRow {
  userId: string | null;
  createdAt: Date;
  /** events.event (named so the event-name scanner never mistakes a read for a log call). */
  eventName: string;
  message: string;
  metadata: unknown;
}

/**
 * In `scope` (A by default: no account, created before the cutoff). B: no
 * account, CUTOFF <= created < CUTOFF2 (strict), a tenant or unclassified
 * name (orphanMessageKept false) or an audit name. T: tenant_deleted, except
 * the rows A / B cover (user-less, before CUTOFF2): the scopes are disjoint.
 */
export function isOrphanEventInScope(row: Pick<OrphanEventRow, "userId" | "createdAt" | "eventName">, scope: OrphanScope = "A"): boolean {
  const t = row.createdAt.getTime();
  switch (scope) {
    case "A":
      return row.userId === null && t < ORPHAN_EVENTS_CUTOFF.getTime();
    case "B":
      return (
        row.userId === null &&
        t >= ORPHAN_EVENTS_CUTOFF.getTime() &&
        t < ORPHAN_EVENTS_CUTOFF2.getTime() &&
        (isAuditEvent(row.eventName) || !orphanMessageKept(row.eventName))
      );
    case "T":
      return row.eventName === TENANT_DELETED_EVENT && !(row.userId === null && t < ORPHAN_EVENTS_CUTOFF2.getTime());
  }
}

/** The scope a row belongs to (at most one: they are disjoint), or null. */
export function orphanScopeOf(row: Pick<OrphanEventRow, "userId" | "createdAt" | "eventName">): OrphanScope | null {
  return ORPHAN_SCOPES.find((s) => isOrphanEventInScope(row, s)) ?? null;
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

/**
 * The pure decision: does this row change, and to what, in `scope` (A by
 * default). The same content rules in every scope: B only differs by which
 * rows it reaches; T's rows are all tenant_deleted (the audit branch: by shape).
 */
export function decideOrphanEventScrub(row: OrphanEventRow, scope: OrphanScope = "A"): OrphanEventChange | null {
  if (!isOrphanEventInScope(row, scope)) return null;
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

/**
 * The admin-only `tenant_event_without_account` rows (lib/logger.ts, #818: a
 * tenant-class event written with no account) of the last 24 h, by
 * metadata.originalEvent. Reported on the 04 UTC count line and on every
 * write run's admin line: the source that would refill the orphan scope.
 */
export type AccountlessTenantEvents = { total: number; byName: ReadonlyArray<{ name: string | null; n: number }> };
/** At most this many originalEvent names shown; the rest is "… (+k more)". */
export const ACCOUNTLESS_NAMES_SHOWN = 10;

/** "tenant events written without an account (last 24 h): N [name × n, …]"; "(count unavailable)" when the read failed. */
export function accountlessTenantEventsPart(a: AccountlessTenantEvents | null): string {
  const head = "tenant events written without an account (last 24 h): ";
  if (a === null) return `${head}(count unavailable)`;
  if (a.total === 0) return `${head}0`;
  const merged = new Map<string, number>();
  for (const { name, n } of a.byName) {
    const k = name !== null && SAFE_NAME.test(name) ? name : "[unnamed]";
    merged.set(k, (merged.get(k) ?? 0) + n);
  }
  const sorted = [...merged].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const shown = sorted.slice(0, ACCOUNTLESS_NAMES_SHOWN).map(([name, n]) => `${name} × ${n}`);
  const more = sorted.length - ACCOUNTLESS_NAMES_SHOWN;
  return `${head}${a.total} [${shown.join(", ")}${more > 0 ? `, … (+${more} more)` : ""}]`;
}

/** Why a write run stopped starting passes (null: the scope was drained first). */
export type OrphanScrubStop = "passes" | "scrub-time" | "route-time";

/** ONE scope's write run (runOrphanScrubWriteLoop). */
export type OrphanEventsScrubbed = {
  state: "scrubbed";
  /** The scope this run wrote (A when the caller named none). */
  scope?: OrphanScope;
  changed: number;
  unclassified: number;
  /** The in-scope candidates left, counted ONCE at the end; null when no pass ran (the route was already over its budget). */
  remaining: number | null;
  unclassifiedNames: readonly string[];
  /** Passes run (a pass = one keyset page of at most ORPHAN_EVENTS_SCRUB_CAP rows). */
  passes: number;
  /** This scope's own time (its passes + the final count), ms. */
  elapsedMs: number;
  /**
   * The time its candidate SELECTs took (all passes, not the final count),
   * whole ms; unset when nothing was read (drained). Shown for T on the
   * daily re-verify (its full scan: a growing events table shows there).
   */
  scanMs?: number;
  /** The route's time when the step ended (from the route's start), ms. */
  routeElapsedMs: number;
  stoppedBy: OrphanScrubStop | null;
  /** The daily re-verify run (04 UTC): the marker was not read, the scope was. */
  verify: boolean;
  /**
   * The drained marker: "drained" = set, so the run read nothing else and
   * returned; "recorded" = the first (cursor-less) pass found nothing, marker
   * written; "cleared" = the re-verify found candidates, the marker removed
   * before scrubbing them; "none" = not touched. `at` = the marker's time.
   */
  marker: { action: "none" | "drained" | "recorded" | "cleared"; at: string | null };
};

/** One WRITE run over the three scopes (runOrphanScrubAllScopes), under one shared budget. */
export type OrphanEventsWriteRun = {
  state: "scrubbed";
  /** Each scope's run (a scope the budget never reached: passes 0, remaining null). */
  scopes: Readonly<Record<OrphanScope, OrphanEventsScrubbed>>;
  /** Rows changed, all scopes. */
  changed: number;
  /** Passes run, all scopes (the shared ORPHAN_EVENTS_SCRUB_MAX_PASSES cap). */
  passes: number;
  /** The step's own time (all scopes), ms. */
  elapsedMs: number;
  /** The route's time when the step ended (from the route's start), ms. */
  routeElapsedMs: number;
  /** The first budget stop met (A's, else B's, else T's), or null. */
  stoppedBy: OrphanScrubStop | null;
  verify: boolean;
};

export type OrphanEventsScrubResult =
  | { state: "skipped" }
  | { state: "failed" }
  | {
      state: "counted";
      /** Scope A: in-scope rows the decision read (up to the cap): a SAMPLE when it equals the cap. */
      examined: number;
      wouldChange: number;
      unclassified: number;
      /** Scope A: ALL in-scope candidate rows (the SQL candidate filter's count(*), write mode's `remaining` query). */
      total: number;
      /** The event names of the rows counted in `unclassified` (names only). */
      unclassifiedNames: readonly string[];
      /** Scope B: all its candidate rows (the same count(*) under B's scope). */
      totalB: number;
      /** Scope T: all old-shape tenant_deleted rows (the same count(*) under T's scope); null when that read failed. */
      totalT: number | null;
      /** How long T's count (a full scan: no index serves it) took, whole ms; null when it failed (unset in hand-built results). */
      scanTMs?: number | null;
      /** tenant_event_without_account rows of the last 24 h (null: the read failed). */
      accountless: AccountlessTenantEvents | null;
    }
  | OrphanEventsWriteRun;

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

/** T's count on the count line: "N in scope (scan M ms)", or "scan failed" when its read failed. */
export function orphanScanCountPart(total: number | null, scanMs: number | null | undefined): string {
  if (total === null) return "scan failed";
  return `${total} in scope${typeof scanMs === "number" ? ` (scan ${scanMs} ms)` : ""}`;
}

/** Whole, non-negative ms between two clock readings. */
export function orphanScanMs(fromMs: number, toMs: number): number {
  return Math.max(0, Math.round(toMs - fromMs));
}

/** One scope's part of the write summary: "N (of which unclassified: U [names]; remaining: R)". */
export function orphanScopeSummary(r: OrphanEventsScrubbed): string {
  return `${r.changed} (of which unclassified: ${r.unclassified}${unclassifiedNamesPart(r.unclassifiedNames)}; remaining: ${r.remaining ?? "not counted"})`;
}

/** Write-mode passes a full scrub takes at the cap. */
export function orphanScrubPasses(total: number, cap = ORPHAN_EVENTS_SCRUB_CAP): number {
  return Math.ceil(total / cap);
}

/** Hourly write runs a full scrub takes at most (ORPHAN_EVENTS_SCRUB_MAX_PASSES passes a run; fewer only if the time budget stops a run first). */
export function orphanScrubHourlyRuns(total: number): number {
  return Math.ceil(orphanScrubPasses(total) / ORPHAN_EVENTS_SCRUB_MAX_PASSES);
}

/** The cron summary's `orphanEvents` field: counts and event names only, never an id or a payload. */
export function orphanEventsSummary(r: OrphanEventsScrubResult): string {
  switch (r.state) {
    case "counted": {
      // The sample note only when the sample was cut at the cap (then M / U describe those rows only).
      const sample = r.examined >= ORPHAN_EVENTS_SCRUB_CAP ? `examined ${r.examined} = the cap, ` : "";
      const p = orphanScrubPasses(r.total);
      const h = orphanScrubHourlyRuns(r.total);
      return (
        `orphan events to scrub: ${ORPHAN_SCOPE_LABELS.A}: ${r.total} in scope (${sample}would change ${r.wouldChange}${sample ? " of them" : ""}, ` +
        `of which unclassified: ${r.unclassified}${unclassifiedNamesPart(r.unclassifiedNames)}; ` +
        `when on: ~${p} pass${p === 1 ? "" : "es"} of ${ORPHAN_EVENTS_SCRUB_CAP}, up to ${ORPHAN_EVENTS_SCRUB_MAX_PASSES} per hourly run: ~${h} hourly run${h === 1 ? "" : "s"}); ` +
        `${ORPHAN_SCOPE_LABELS.B}: ${r.totalB} in scope; ${ORPHAN_SCOPE_LABELS.T}: ${orphanScanCountPart(r.totalT, r.scanTMs)}; ` +
        accountlessTenantEventsPart(r.accountless)
      );
    }
    case "scrubbed":
      return `orphan events scrubbed: ${ORPHAN_SCOPES.map((s) => `${ORPHAN_SCOPE_LABELS[s]}: ${orphanScopeSummary(r.scopes[s])}`).join("; ")}`;
    default:
      return `orphan events: ${r.state}`;
  }
}

// ─── Write mode: the pass loop (keyset paging + budget) ─────────────────
// Pure over injected DB operations (lib/events/orphan-scrub-run.ts gives the
// real ones; the unit test an in-memory store). Within ONE run:
//   - a pass selects at most ORPHAN_EVENTS_SCRUB_CAP candidates with id >
//     the last id this run already selected (KEYSET: no pass re-reads a row
//     this run handled, and the index range starts past the scrubbed part),
//     ORDER BY id; the cursor lives in the run only (no stored state: the
//     next run starts from the scope again, where the candidate filter
//     already excludes every scrubbed row);
//   - its changes are written as autocommit UPDATE statements of at most
//     ORPHAN_EVENTS_UPDATE_CHUNK rows (each one atomic: a run CUT anywhere
//     leaves every row either fully scrubbed or untouched);
//   - a pass with fewer rows than the cap drained the scope: stop;
//   - before STARTING a pass: stop at ORPHAN_EVENTS_SCRUB_MAX_PASSES passes,
//     ORPHAN_EVENTS_SCRUB_BUDGET_MS of passes, or the route at
//     ORPHAN_EVENTS_ROUTE_BUDGET_MS since its start;
//   - `remaining` is counted ONCE at the end, except when the FIRST pass (no
//     cursor, the count's own WHERE) found nothing: then it IS 0;
//   - the DRAINED MARKER (orphanScrubDrainedKey): a run whose first pass
//     found nothing records it; an HOURLY run reads it first (ONE
//     primary-key read on app_settings) and, when set, returns at once (no
//     events read, no UPDATE, no count): the hourly no-op is O(1). The daily
//     re-verify (`verify`, 04 UTC) ignores it and reads the scope in full;
//     when it finds candidates it CLEARS the marker (before writing) and
//     scrubs them.

/** Which budget stops the next pass from starting, or null. */
export function orphanScrubBudgetStop(s: { passes: number; scrubElapsedMs: number; routeElapsedMs: number }): OrphanScrubStop | null {
  if (s.passes >= ORPHAN_EVENTS_SCRUB_MAX_PASSES) return "passes";
  if (s.scrubElapsedMs >= ORPHAN_EVENTS_SCRUB_BUDGET_MS) return "scrub-time";
  if (s.routeElapsedMs >= ORPHAN_EVENTS_ROUTE_BUDGET_MS) return "route-time";
  return null;
}

export type OrphanScrubCandidate = OrphanEventRow & { id: string };
export type OrphanScrubChange = OrphanEventChange & { id: string; eventName: string };

export interface OrphanScrubWriteOps {
  /** In-scope candidate rows with id > afterId (every one when null), ORDER BY id, at most `limit`. */
  selectPass(afterId: string | null, limit: number): Promise<OrphanScrubCandidate[]>;
  /** ONE autocommit UPDATE of these rows (at most ORPHAN_EVENTS_UPDATE_CHUNK): the ids it changed. */
  updateChunk(chunk: readonly OrphanScrubChange[]): Promise<ReadonlySet<string>>;
  /** Every in-scope candidate left (the count-only total's query). */
  countRemaining(): Promise<number>;
  /** The marker under `key` (one primary-key read), or null. */
  readMarker(key: string): Promise<string | null>;
  /** Records (upserts) the marker under `key`. */
  recordMarker(key: string, at: string): Promise<void>;
  /** Removes the marker under `key`: its previous value, or null when there was none. */
  clearMarker(key: string): Promise<string | null>;
}

export type OrphanScrubLoopOptions = {
  routeStartMs?: number;
  clock?: () => number;
  verify?: boolean;
  /** The scope this run writes (default A): its decision and its own drained marker. */
  scope?: OrphanScope;
  /** SHARED budget: the step's start (the 45 s of passes count from it; default: this run's start). */
  stepStartMs?: number;
  /** SHARED budget: passes the earlier scopes of this step already ran (the 12-pass cap counts them). */
  passesBefore?: number;
  /** The clock the SELECT durations (scanMs) are read on: `clock` when injected, else performance.now(). */
  scanClock?: () => number;
};

/** One scope's write run. Throws on a DB error (the caller reports it); what was written before stays written. */
export async function runOrphanScrubWriteLoop(ops: OrphanScrubWriteOps, opts: OrphanScrubLoopOptions = {}): Promise<OrphanEventsScrubbed> {
  const clock = opts.clock ?? Date.now;
  const startMs = clock();
  const routeStartMs = opts.routeStartMs ?? startMs;
  const budgetStartMs = opts.stepStartMs ?? startMs;
  const passesBefore = opts.passesBefore ?? 0;
  const verify = opts.verify === true;
  const scope = opts.scope ?? "A";
  const scanClock = opts.scanClock ?? opts.clock ?? (() => performance.now());
  let scanMs = 0;
  const key = orphanScopeDrainedKey(scope);
  if (!verify) {
    const at = await ops.readMarker(key);
    if (at !== null) {
      const end = clock();
      return { state: "scrubbed", scope, changed: 0, unclassified: 0, remaining: 0, unclassifiedNames: [], passes: 0, elapsedMs: end - startMs, routeElapsedMs: end - routeStartMs, stoppedBy: null, verify, marker: { action: "drained", at } };
    }
  }
  let marker: OrphanEventsScrubbed["marker"] = { action: "none", at: null };
  let passes = 0;
  let changed = 0;
  let unclassified = 0;
  const unclassifiedNames: string[] = [];
  let afterId: string | null = null;
  let stoppedBy: OrphanScrubStop | null = null;
  let firstPassEmpty = false;
  for (;;) {
    const now = clock();
    stoppedBy = orphanScrubBudgetStop({ passes: passesBefore + passes, scrubElapsedMs: now - budgetStartMs, routeElapsedMs: now - routeStartMs });
    if (stoppedBy) break;
    const s0 = scanClock();
    const rows = await ops.selectPass(afterId, ORPHAN_EVENTS_SCRUB_CAP);
    scanMs += scanClock() - s0;
    passes++;
    if (passes === 1 && rows.length === 0) firstPassEmpty = true;
    // The re-verify found candidates: the marker goes BEFORE any write (a cut run never leaves a stale marker).
    if (verify && passes === 1 && rows.length > 0) {
      const was = await ops.clearMarker(key);
      if (was !== null) marker = { action: "cleared", at: was };
    }
    const changes = rows.flatMap((r) => {
      const c = decideOrphanEventScrub(r, scope);
      return c ? [{ id: r.id, eventName: r.eventName, ...c }] : [];
    });
    for (let i = 0; i < changes.length; i += ORPHAN_EVENTS_UPDATE_CHUNK) {
      const chunk = changes.slice(i, i + ORPHAN_EVENTS_UPDATE_CHUNK);
      const done = await ops.updateChunk(chunk);
      for (const c of chunk) {
        if (!done.has(c.id)) continue;
        changed++;
        if (!c.unclassified) continue;
        unclassified++;
        unclassifiedNames.push(c.eventName);
      }
    }
    if (rows.length < ORPHAN_EVENTS_SCRUB_CAP) break;
    afterId = rows[rows.length - 1]!.id;
  }
  const remaining = passes === 0 ? null : firstPassEmpty ? 0 : await ops.countRemaining();
  if (firstPassEmpty) {
    const at = new Date(clock()).toISOString();
    await ops.recordMarker(key, at);
    marker = { action: "recorded", at };
  }
  const end = clock();
  return { state: "scrubbed", scope, changed, unclassified, remaining, unclassifiedNames, passes, elapsedMs: end - startMs, routeElapsedMs: end - routeStartMs, scanMs: orphanScanMs(0, scanMs), stoppedBy, verify, marker };
}

/**
 * One WRITE run over the three scopes, A then B then T, under ONE budget
 * (ORPHAN_EVENTS_SCRUB_MAX_PASSES passes and ORPHAN_EVENTS_SCRUB_BUDGET_MS of
 * passes for the whole step, the route's ORPHAN_EVENTS_ROUTE_BUDGET_MS from
 * its start): a scope the budget does not reach runs no pass (remaining:
 * not counted) and waits for the next hour. Each scope reads / records its
 * OWN drained marker. Throws on a DB error (what was written stays written).
 */
export async function runOrphanScrubAllScopes(
  opsFor: (scope: OrphanScope) => OrphanScrubWriteOps,
  opts: { routeStartMs?: number; clock?: () => number; verify?: boolean } = {},
): Promise<OrphanEventsWriteRun> {
  const clock = opts.clock ?? Date.now;
  const stepStartMs = clock();
  const routeStartMs = opts.routeStartMs ?? stepStartMs;
  const scopes = {} as Record<OrphanScope, OrphanEventsScrubbed>;
  let passes = 0;
  for (const scope of ORPHAN_SCOPES) {
    const r = await runOrphanScrubWriteLoop(opsFor(scope), { routeStartMs, clock, verify: opts.verify, scope, stepStartMs, passesBefore: passes });
    passes += r.passes;
    scopes[scope] = r;
  }
  const end = clock();
  return {
    state: "scrubbed",
    scopes,
    changed: ORPHAN_SCOPES.reduce((n, s) => n + scopes[s].changed, 0),
    passes,
    elapsedMs: end - stepStartMs,
    routeElapsedMs: end - routeStartMs,
    stoppedBy: ORPHAN_SCOPES.map((s) => scopes[s].stoppedBy).find((x) => x !== null) ?? null,
    verify: opts.verify === true,
  };
}

/** Did the run hit or exceed a budget (stopped by one, or its last pass ran past one)? */
export function orphanScrubOverBudget(r: OrphanEventsScrubbed): boolean {
  if (r.marker.action === "drained") return false;
  return r.stoppedBy !== null || r.elapsedMs >= ORPHAN_EVENTS_SCRUB_BUDGET_MS || r.routeElapsedMs >= ORPHAN_EVENTS_ROUTE_BUDGET_MS;
}

/** ONE scope's run as a line (its part of the admin line, with the head). */
export function orphanScrubRunLine(r: OrphanEventsScrubbed): string {
  if (r.marker.action === "drained") return `Orphan events scrub (write): ${orphanScrubScopePart(r)}`;
  return `Orphan events scrub (write${r.verify ? ", daily re-verify" : ""}): ${orphanScrubScopePart(r)}`;
}

/** One scope's part: "drained (marker …), nothing read", or its rows / ms / passes / remaining (+ budget, + marker note). */
export function orphanScrubScopePart(r: OrphanEventsScrubbed): string {
  if (r.marker.action === "drained") return `drained (marker ${r.marker.at}), nothing read`;
  const note =
    r.marker.action === "recorded"
      ? `; scope drained: marker recorded (${r.marker.at})`
      : r.marker.action === "cleared"
        ? `; the daily re-verify found candidates: drained marker (${r.marker.at}) cleared`
        : "";
  return orphanScrubRunLineBody(r, "") + note;
}

/** Did any scope of the run hit or exceed a budget? */
export function orphanScrubRunOverBudget(r: OrphanEventsWriteRun): boolean {
  return ORPHAN_SCOPES.some((s) => orphanScrubOverBudget(r.scopes[s]));
}

/**
 * The ONE admin line every write run logs (orphan_events_scrub_run): counts
 * and times only, EACH scope's part, separated by " | ":
 *   Orphan events scrub (write[, daily re-verify]): scope A (…): <part> | scope B (…): <part> | tenant_deleted (old shape): <part>
 */
export function orphanScrubRunLineAll(r: OrphanEventsWriteRun): string {
  const head = `Orphan events scrub (write${r.verify ? ", daily re-verify" : ""}): `;
  return head + ORPHAN_SCOPES.map((s) => `${ORPHAN_SCOPE_LABELS[s]}: ${orphanScrubScopePart(r.scopes[s])}`).join(" | ");
}

function orphanScrubRunLineBody(r: OrphanEventsScrubbed, head: string): string {
  const base =
    `${head}${r.changed} row${r.changed === 1 ? "" : "s"} changed in ${r.elapsedMs} ms over ` +
    `${r.passes} pass${r.passes === 1 ? "" : "es"} (remaining: ${r.remaining ?? "not counted"})` +
    // T's full scan, on the daily re-verify's line (VP 17/12: a growing events table shows there).
    (r.scope === "T" && r.verify && r.passes > 0 && typeof r.scanMs === "number" ? ` (scan ${r.scanMs} ms)` : "");
  switch (r.stoppedBy) {
    case "passes":
      return `${base}; BUDGET HIT: stopped at the ${ORPHAN_EVENTS_SCRUB_MAX_PASSES}-pass cap`;
    case "scrub-time":
      return `${base}; BUDGET HIT: stopped after ${ORPHAN_EVENTS_SCRUB_BUDGET_MS} ms of passes`;
    case "route-time":
      return `${base}; BUDGET HIT: the route had run ${r.routeElapsedMs} ms (budget ${ORPHAN_EVENTS_ROUTE_BUDGET_MS} ms), no new pass started`;
    default:
      return orphanScrubOverBudget(r)
        ? `${base}; OVER BUDGET: the last pass ran past it (step ${r.elapsedMs} ms / ${ORPHAN_EVENTS_SCRUB_BUDGET_MS} ms, route ${r.routeElapsedMs} ms / ${ORPHAN_EVENTS_ROUTE_BUDGET_MS} ms)`
        : base;
  }
}
