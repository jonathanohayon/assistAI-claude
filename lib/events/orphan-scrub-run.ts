// #708: the DB step for the events left unscrubbed by accounts deleted before
// #706 (the rule, the scope and the decision: lib/events/orphan-scrub.ts).
// SERVER-ONLY. Run by the EXISTING trial-cleanup cron
// (app/api/cron/trial-cleanup/route.ts, hourly): WRITE mode EVERY hour,
// COUNT-ONLY mode in ONE UTC hour of the day (ORPHAN_EVENTS_SCRUB_HOUR_UTC,
// one count line a day) (orphanScrubRunsAt). FAIL-OPEN: never throws into the
// cron; a failure is one admin event `orphan_events_scrub_failed` (mode +
// error class only).
//
// Two modes (ORPHAN_EVENTS_SCRUB, parseOrphanEventsScrubSwitch):
//   - COUNT-ONLY (default): reads up to ORPHAN_EVENTS_SCRUB_CAP in-scope rows
//     (by id), decides each one, writes NOTHING; reports N examined / M that
//     would change / U of those under an unclassified name (+ their names),
//     and the TOTAL of in-scope candidates (the SQL candidate filter's
//     count(*), the same query as write mode's `remaining`): N is the cap
//     when the backlog is bigger, so M / U are then a sample, the total is not.
//     COST [INF, unmeasured]: the scope's leading `user_id IS NULL` can use
//     events_user_event_created_idx (user_id, event, created_at), but every
//     in-scope row's heap tuple is read for the message / jsonpath test, so
//     the count is one pass over all user-less pre-cutoff rows, once a day;
//   - WRITE ("on"): passes of up to the cap rows the SQL candidate filter
//     marks personal (keyset-paged by id within the run, under a pass / time
//     budget: lib/events/orphan-scrub.ts runOrphanScrubWriteLoop), each row
//     decided with the same pure function; only the ones that change are
//     rewritten (message blanked only where decided, metadata replaced only
//     where decided: other columns and unchanged values are left to Postgres
//     as they are), in autocommit UPDATE statements of at most 500 rows; then
//     what remains is counted once. Every write run logs ONE admin line
//     `orphan_events_scrub_run` (rows changed, ms, passes, budget hit).
//     DRAINED MARKER (app_settings, key orphanScrubDrainedKey(): it encodes
//     the cutoff): recorded when a run's first pass finds nothing; an hourly
//     run that finds it returns after that ONE primary-key read (no events
//     read). The 04 UTC write run is the daily RE-VERIFY: it ignores the
//     marker, reads the scope in full, and clears the marker if it finds
//     candidates.
//   - BOTH modes report « tenant events written without an account (last
//     24 h) » (#818's tenant_event_without_account rows, by originalEvent:
//     what would refill the scope) on the count line / the admin line; ONE
//     read on events_user_event_created_idx; a failed read is « (count
//     unavailable) », never a throw.
//
// AUDIT names (lib/events/audit-events.ts): decided and selected by their own
// keep spec (auditCandidateSql), excluded from the generic branch.
//
// THREE SCOPES (lib/events/orphan-scrub.ts OrphanScope; orphanScopeSql below),
// the same candidate filter in each, each with its own drained marker; a write
// run takes A, then B, then T under ONE budget (12 passes / 45 s of passes /
// the route's 60 s); count-only counts each one. COST [INF, unmeasured]:
//   - A: as above;
//   - B: `user_id IS NULL` leads events_user_event_created_idx (user_id,
//     event, created_at); the created_at window and the name lists are
//     filters on it (no skip scan before Postgres 18), so a B read walks the
//     index's user-less entries (all dates) and reads the heap of the
//     window's rows only; same order of cost as A's;
//   - T: `event = 'tenant_deleted'` with ANY user_id: the index leads with
//     user_id, so NO index range serves it: a T read is a full scan (the
//     events heap, or that whole index with the event as an index filter),
//     bounded like A's (ORDER BY id LIMIT the cap, keyset within the run).
//     Paid: once per write run until T drains (tenant_deleted rows are few:
//     one admin deletion each, so one pass drains them), then the marker
//     makes the hourly runs ONE key read; once a day in the 04 UTC re-verify
//     (one read, no count when empty) and once a day by the count-only count.
//
// BATCH SELECTION (write mode): the candidate filter is the scrub's own rule
// as a jsonpath predicate (+ "a non-empty message under a name whose message
// is not kept": tenant or unclassified), built from the same constants and
// the lists derived from lib/event-classes.ts. A scrubbed row no longer matches it, and a row with
// nothing personal never did, so the selection shrinks to empty once every
// changeable row is done: no run rescans unchangeable rows, and `remaining`
// reaches 0 (a cursor stored somewhere would be state to keep, and a JS-only
// decision cannot count what remains without reading every row). The keyset
// cursor (id > the last selected id) lives WITHIN one run only: it stops a
// run's later passes from walking the index range its earlier passes already
// covered (scrubbed rows the filter rejects one by one: measured, a 5,000 pass
// went from ~0.3 s to 2.6 s as the backlog drained without it).

import { and, asc, eq, gte, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { appSettings, events } from "@/lib/db/schema";
import { getSetting, setSetting } from "@/lib/settings";
import { logEvent } from "@/lib/logger";
import { SCRUBBED_MESSAGE } from "@/lib/events/scrub";
import {
  accountlessTenantEventsPart,
  AUDIT_BAD_VALUE_JSONPATH,
  AUDIT_KEEP_SPEC,
  decideOrphanEventScrub,
  type AccountlessTenantEvents,
  ORPHAN_EVENTS_CUTOFF,
  ORPHAN_EVENTS_CUTOFF2,
  ORPHAN_EVENTS_SCRUB_CAP,
  ORPHAN_EVENTS_SCRUB_HOUR_UTC,
  ORPHAN_MESSAGE_KEPT_LISTS,
  ORPHAN_NESTED_PAIRS_JSONPATH,
  ORPHAN_ROOT_PAIRS_JSONPATH,
  ORPHAN_SCOPES,
  orphanScanMs,
  orphanScrubRunLineAll,
  orphanScrubRunOverBudget,
  orphanScrubRunsAt,
  parseOrphanEventsScrubSwitch,
  runOrphanScrubAllScopes,
  TENANT_DELETED_EVENT,
  type OrphanScope,
  type OrphanEventsScrubMode,
  type OrphanEventsScrubResult,
  type OrphanScrubChange,
  type OrphanScrubWriteOps,
} from "@/lib/events/orphan-scrub";

/** Scope A: no account, created before the cutoff. */
const inScope = (): SQL => orphanScopeSql("A");

/** SQL: this row carries something the decision would change (see the header). */
const inList = (names: readonly string[]) => sql`${events.event} IN (${sql.join(names.map((n) => sql`${n}`), sql`, `)})`;

/**
 * SQL side of isOrphanEventInScope (lib/events/orphan-scrub.ts), per scope:
 *   A: user_id IS NULL AND created_at < CUTOFF
 *   B: user_id IS NULL AND created_at >= CUTOFF AND created_at < CUTOFF2
 *      AND (event IN <audit names> OR NOT <message kept: the admin lists>)
 *   T: event = 'tenant_deleted' AND (user_id IS NOT NULL OR created_at >= CUTOFF2)
 *      (the rows A / B cover are theirs: the scopes are disjoint)
 */
export function orphanScopeSql(scope: OrphanScope): SQL {
  switch (scope) {
    case "A":
      return and(isNull(events.userId), lt(events.createdAt, ORPHAN_EVENTS_CUTOFF))!;
    case "B":
      return and(
        isNull(events.userId),
        gte(events.createdAt, ORPHAN_EVENTS_CUTOFF),
        lt(events.createdAt, ORPHAN_EVENTS_CUTOFF2),
        sql`(${inList(ORPHAN_MESSAGE_KEPT_LISTS.auditNames)} OR NOT ${messageKeptSql()})`,
      )!;
    case "T":
      return and(eq(events.event, TENANT_DELETED_EVENT), or(isNotNull(events.userId), gte(events.createdAt, ORPHAN_EVENTS_CUTOFF2)))!;
  }
}

/**
 * The UPDATE's re-check of the scope on the row it writes (alias e): a row
 * linked or re-dated meanwhile is never touched. The name part of B / T is
 * not repeated (a row's event never changes; the chunk was selected under it).
 */
function scopeGuardSql(scope: OrphanScope): SQL {
  const c1 = ORPHAN_EVENTS_CUTOFF.toISOString();
  const c2 = ORPHAN_EVENTS_CUTOFF2.toISOString();
  switch (scope) {
    case "A":
      return sql`e.user_id IS NULL AND e.created_at < ${c1}::timestamptz`;
    case "B":
      return sql`e.user_id IS NULL AND e.created_at >= ${c1}::timestamptz AND e.created_at < ${c2}::timestamptz`;
    case "T":
      return sql`e.event = ${TENANT_DELETED_EVENT} AND (e.user_id IS NOT NULL OR e.created_at >= ${c2}::timestamptz)`;
  }
}

/** SQL: the message is kept (orphanMessageKept, from ORPHAN_MESSAGE_KEPT_LISTS; `left` = a literal prefix, no LIKE wildcard). */
function messageKeptSql(): SQL {
  const L = ORPHAN_MESSAGE_KEPT_LISTS;
  const prefixed = sql.join(L.prefixes.map((p) => sql`left(${events.event}, ${p.length}) = ${p}`), sql` OR `);
  return sql`(${inList(L.keptTableNames)} OR (NOT ${inList(L.tableNames)} AND (${prefixed})))`;
}

/** SQL: the keys an audit row keeps, by its name (AUDIT_KEEP_SPEC), as text[]. */
function auditKeepKeysSql(): SQL {
  const arr = (keys: readonly string[]) => (keys.length ? sql`ARRAY[${sql.join(keys.map((k) => sql`${k}`), sql`, `)}]::text[]` : sql`'{}'::text[]`);
  const whens = sql.join(AUDIT_KEEP_SPEC.map((a) => sql`WHEN ${a.name} THEN ${arr(a.keep)}`), sql` `);
  return sql`(CASE ${events.event} ${whens} ELSE '{}'::text[] END)`;
}

/**
 * An AUDIT row (by name) is a candidate when scrubAuditEvent would change it:
 * its message is not its code, or its metadata is not an object, holds a
 * key outside the spec, or a value the spec drops (the decision's rule).
 */
export function auditCandidateSql(): SQL {
  return sql`(${inList(ORPHAN_MESSAGE_KEPT_LISTS.auditNames)} AND (
    ${events.message} <> ${events.event}
    OR CASE WHEN jsonb_typeof(${events.metadata}) <> 'object' THEN true
            ELSE (${events.metadata} - ${auditKeepKeysSql()}) <> '{}'::jsonb
                 OR jsonb_path_exists(${events.metadata}, ${AUDIT_BAD_VALUE_JSONPATH}::jsonpath) END))`;
}

export function orphanCandidateSql(): SQL {
  return or(
    auditCandidateSql(),
    and(
      sql`NOT ${inList(ORPHAN_MESSAGE_KEPT_LISTS.auditNames)}`,
      or(
        sql`(${events.message} <> ${SCRUBBED_MESSAGE} AND NOT ${messageKeptSql()})`,
        sql`jsonb_typeof(${events.metadata}) <> 'object'`,
        sql`jsonb_path_exists(${events.metadata}, ${ORPHAN_ROOT_PAIRS_JSONPATH}::jsonpath)`,
        sql`jsonb_path_exists(${events.metadata}, ${ORPHAN_NESTED_PAIRS_JSONPATH}::jsonpath)`,
      ),
    ),
  )!;
}

type Row = { id: string; userId: string | null; createdAt: Date; eventName: string; message: string; metadata: unknown };
const rowFields = { id: events.id, userId: events.userId, createdAt: events.createdAt, eventName: events.event, message: events.message, metadata: events.metadata };

/** In-scope candidate rows of `scope`, ALL of them: count-only's totals and write mode's `remaining` (one query). */
async function countOrphanCandidates(scope: OrphanScope): Promise<number> {
  const [left] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(orphanScopeSql(scope), orphanCandidateSql()));
  return Number(left?.n ?? 0);
}

/** The real write-mode operations of one scope (a DB test wraps them to observe the statements). */
export function orphanScrubDbOpsFor(scope: OrphanScope): OrphanScrubWriteOps {
  return {
    selectPass: async (afterId, limit) =>
      db
        .select(rowFields)
        .from(events)
        // KEYSET: id > the run's last selected id (uuid order, the primary key's index).
        .where(and(orphanScopeSql(scope), orphanCandidateSql(), afterId === null ? undefined : sql`${events.id} > ${afterId}::uuid`))
        .orderBy(asc(events.id))
        .limit(limit),
    updateChunk: async (chunk: readonly OrphanScrubChange[]) => {
      const values = sql.join(
        chunk.map((c) => sql`(${c.id}::uuid, ${c.message}::text, ${c.metadata ? JSON.stringify(c.metadata) : null}::jsonb)`),
        sql`, `,
      );
      // ONE autocommit statement (atomic: all of the chunk or none of it).
      // The scope again in the WHERE: a row linked or re-dated meanwhile is never touched.
      const done = await db.execute(sql`
        UPDATE events AS e
        -- The new message (SCRUBBED_MESSAGE, or an audit row's code: #840), or NULL = kept.
        SET message = COALESCE(v.msg, e.message),
            metadata = COALESCE(v.m, e.metadata)
        FROM (VALUES ${values}) AS v(id, msg, m)
        WHERE e.id = v.id AND ${scopeGuardSql(scope)}
        RETURNING e.id::text AS id`);
      return new Set((Array.isArray(done) ? done : (done as { rows: unknown[] }).rows).map((r) => String((r as { id: unknown }).id)));
    },
    countRemaining: () => countOrphanCandidates(scope),
    // The drained marker: app_settings, by its primary key.
    readMarker: (key) => getSetting(key),
    recordMarker: (key, at) => setSetting(key, at),
    clearMarker: async (key) => {
      const [was] = await db.delete(appSettings).where(eq(appSettings.key, key)).returning({ value: appSettings.value });
      return was?.value ?? null;
    },
  };
}

/** Scope A's real operations (the DB suite's spy wraps them). */
export const orphanScrubDbOps: OrphanScrubWriteOps = orphanScrubDbOpsFor("A");

export type OrphanScrubRunOptions = {
  /** The route's start (Date.now() ms): the route budget counts from it. Default: the step's own start. */
  routeStartMs?: number;
  /** Injected clock (tests). */
  clock?: () => number;
  /** Injected write operations for scope A only (tests; B and T keep the real ones). */
  ops?: OrphanScrubWriteOps;
  /** Injected write operations for every scope (tests); wins over `ops`. */
  opsFor?: (scope: OrphanScope) => OrphanScrubWriteOps;
  /** The daily re-verify (the 04 UTC write run): ignore the drained marker, read the scope. */
  verify?: boolean;
};

const DAY_MS = 24 * 3600 * 1000;

/**
 * The tenant_event_without_account rows (#818) since `since`, by
 * metadata.originalEvent. ONE read on events_user_event_created_idx
 * (user_id, event, created_at): user_id IS NULL + event = + created_at >=.
 */
export function accountlessTenantEventsQuery(since: Date) {
  const name = sql<string | null>`${events.metadata}->>'originalEvent'`;
  return db
    .select({ name, n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(isNull(events.userId), eq(events.event, "tenant_event_without_account"), gte(events.createdAt, since)))
    .groupBy(name);
}

/** The last 24 h's count; null when the read fails (never throws: the run goes on). */
export async function countAccountlessTenantEvents(nowMs: number): Promise<AccountlessTenantEvents | null> {
  try {
    const rows = await accountlessTenantEventsQuery(new Date(nowMs - DAY_MS));
    const byName = rows.map((r) => ({ name: r.name ?? null, n: Number(r.n) }));
    return { total: byName.reduce((t, r) => t + r.n, 0), byName };
  } catch {
    return null;
  }
}

/**
 * T's count (a full scan: no index serves `event =` with any user_id), TIMED
 * on `clock` (VP 17/12: the 04 line prints it, so a growing events table
 * shows before it costs; then a partial index). A failed read → totalT
 * null (« scan failed » on the line), never a throw.
 */
export async function countScopeTTimed(clock: () => number): Promise<{ totalT: number | null; scanTMs: number | null }> {
  const t0 = clock();
  try {
    const totalT = await countOrphanCandidates("T");
    return { totalT, scanTMs: orphanScanMs(t0, clock()) };
  } catch {
    return { totalT: null, scanTMs: null };
  }
}

/** One run in `mode`. Throws on a DB error (orphanEventsScrubSafely reports it). */
export async function runOrphanEventsScrub(mode: OrphanEventsScrubMode, opts: OrphanScrubRunOptions = {}): Promise<OrphanEventsScrubResult> {
  if (mode !== "on") {
    const rows: Row[] = await db.select(rowFields).from(events).where(inScope()).orderBy(asc(events.id)).limit(ORPHAN_EVENTS_SCRUB_CAP);
    const decided = rows.flatMap((r) => {
      const c = decideOrphanEventScrub(r);
      return c ? [{ ...c, eventName: r.eventName }] : [];
    });
    const unclassified = decided.filter((c) => c.unclassified);
    return {
      state: "counted",
      examined: rows.length,
      wouldChange: decided.length,
      unclassified: unclassified.length,
      total: await countOrphanCandidates("A"),
      unclassifiedNames: unclassified.map((c) => c.eventName),
      totalB: await countOrphanCandidates("B"),
      ...(await countScopeTTimed(opts.clock ?? (() => performance.now()))),
      accountless: await countAccountlessTenantEvents((opts.clock ?? Date.now)()),
    };
  }

  const opsFor = opts.opsFor ?? ((s: OrphanScope) => (s === "A" && opts.ops ? opts.ops : orphanScrubDbOpsFor(s)));
  const r = await runOrphanScrubAllScopes(opsFor, { routeStartMs: opts.routeStartMs, clock: opts.clock, verify: opts.verify });
  const overBudget = orphanScrubRunOverBudget(r);
  const accountless = await countAccountlessTenantEvents((opts.clock ?? Date.now)());
  // ONE admin line per write run: counts and times only (no id, no name, no payload), each scope's part.
  const scopes = Object.fromEntries(
    ORPHAN_SCOPES.map((s) => {
      const x = r.scopes[s];
      return [s, { changed: x.changed, remaining: x.remaining, passes: x.passes, stoppedBy: x.stoppedBy, marker: x.marker.action, markerAt: x.marker.at, scanMs: x.scanMs ?? null }];
    }),
  );
  await logEvent({
    source: "web",
    level: overBudget ? "warn" : "info",
    event: "orphan_events_scrub_run",
    message: `${orphanScrubRunLineAll(r)}; ${accountlessTenantEventsPart(accountless)}`,
    metadata: { changed: r.changed, elapsedMs: r.elapsedMs, passes: r.passes, routeElapsedMs: r.routeElapsedMs, stoppedBy: r.stoppedBy, overBudget, verify: r.verify, accountless: accountless?.total ?? null, scopes },
  }).catch(() => {});
  return r;
}

const errorClass = (e: unknown) => (e instanceof Error && /^[A-Za-z]{1,64}$/.test(e.name) ? e.name : "unknown");

/**
 * The seam trial-cleanup calls through (a test swaps `run`). The default, in
 * the mode the env switch gives: WRITE every hour, COUNT-ONLY in
 * ORPHAN_EVENTS_SCRUB_HOUR_UTC only (orphanScrubRunsAt). The write run IN
 * that hour is the daily re-verify (ignores the drained marker).
 * `routeStartMs`: the route's own start, for the route budget.
 */
export const orphanEventsScrubHook: { run: (now: Date, routeStartMs?: number) => Promise<OrphanEventsScrubResult> } = {
  run: async (now, routeStartMs) => {
    const mode = parseOrphanEventsScrubSwitch(process.env.ORPHAN_EVENTS_SCRUB);
    if (!orphanScrubRunsAt(mode, now)) return { state: "skipped" };
    return runOrphanEventsScrub(mode, { routeStartMs, verify: now.getUTCHours() === ORPHAN_EVENTS_SCRUB_HOUR_UTC });
  },
};

/** Never throws: a failure is one admin event and a "failed" state. */
export async function orphanEventsScrubSafely(now: Date, routeStartMs?: number): Promise<OrphanEventsScrubResult> {
  try {
    return await orphanEventsScrubHook.run(now, routeStartMs);
  } catch (e) {
    await logEvent({
      source: "web",
      level: "error",
      event: "orphan_events_scrub_failed",
      message: "Orphan events scrub: the step failed",
      // The mode and the error class only: no data, no message text.
      metadata: { mode: parseOrphanEventsScrubSwitch(process.env.ORPHAN_EVENTS_SCRUB), errorClass: errorClass(e) },
    }).catch(() => {});
    return { state: "failed" };
  }
}
