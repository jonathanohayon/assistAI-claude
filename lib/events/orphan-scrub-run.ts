// #708: the DB step for the events left unscrubbed by accounts deleted before
// #706 (the rule, the scope and the decision: lib/events/orphan-scrub.ts).
// SERVER-ONLY. Run by the EXISTING trial-cleanup cron
// (app/api/cron/trial-cleanup/route.ts, hourly) in ONE UTC hour of the day
// (ORPHAN_EVENTS_SCRUB_HOUR_UTC), like the vox try's history purge
// (lib/voice-try/purge.ts). FAIL-OPEN: never throws into the cron; a failure
// is one admin event `orphan_events_scrub_failed` (mode + error class only).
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
//   - WRITE ("on"): selects up to the cap rows the SQL candidate filter marks
//     personal, decides each one with the same pure function, rewrites only
//     the ones that change (message blanked only where decided, metadata
//     replaced only where decided: other columns and unchanged values are left
//     to Postgres as they are), then counts what remains.
//
// AUDIT names (lib/events/audit-events.ts): decided and selected by their own
// keep spec (auditCandidateSql), excluded from the generic branch.
//
// BATCH SELECTION (write mode): the candidate filter is the scrub's own rule
// as a jsonpath predicate (+ "a non-empty message under a name whose message
// is not kept": tenant or unclassified), built from the same constants and
// the lists derived from lib/event-classes.ts. A scrubbed row no longer matches it, and a row with
// nothing personal never did, so the selection shrinks to empty once every
// changeable row is done: no run rescans unchangeable rows, and `remaining`
// reaches 0 (a cursor stored somewhere would be state to keep, and a JS-only
// decision cannot count what remains without reading every row).

import { and, asc, isNull, lt, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { SCRUBBED_MESSAGE } from "@/lib/events/scrub";
import {
  AUDIT_BAD_VALUE_JSONPATH,
  AUDIT_KEEP_SPEC,
  decideOrphanEventScrub,
  ORPHAN_EVENTS_CUTOFF,
  ORPHAN_EVENTS_SCRUB_CAP,
  ORPHAN_EVENTS_SCRUB_HOUR_UTC,
  ORPHAN_MESSAGE_KEPT_LISTS,
  ORPHAN_NESTED_PAIRS_JSONPATH,
  ORPHAN_ROOT_PAIRS_JSONPATH,
  parseOrphanEventsScrubSwitch,
  type OrphanEventsScrubMode,
  type OrphanEventsScrubResult,
} from "@/lib/events/orphan-scrub";

const UPDATE_CHUNK = 500;

/** In scope: no account, created before the cutoff. */
const inScope = (): SQL => and(isNull(events.userId), lt(events.createdAt, ORPHAN_EVENTS_CUTOFF))!;

/** SQL: this row carries something the decision would change (see the header). */
const inList = (names: readonly string[]) => sql`${events.event} IN (${sql.join(names.map((n) => sql`${n}`), sql`, `)})`;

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

/** In-scope candidate rows, ALL of them: count-only's total and write mode's `remaining` (one query). */
async function countOrphanCandidates(): Promise<number> {
  const [left] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(inScope(), orphanCandidateSql()));
  return Number(left?.n ?? 0);
}

/** One run in `mode`. Throws on a DB error (orphanEventsScrubSafely reports it). */
export async function runOrphanEventsScrub(mode: OrphanEventsScrubMode): Promise<OrphanEventsScrubResult> {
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
      total: await countOrphanCandidates(),
      unclassifiedNames: unclassified.map((c) => c.eventName),
    };
  }

  const rows: Row[] = await db
    .select(rowFields)
    .from(events)
    .where(and(inScope(), orphanCandidateSql()))
    .orderBy(asc(events.id))
    .limit(ORPHAN_EVENTS_SCRUB_CAP);
  const changes = rows.flatMap((r) => {
    const c = decideOrphanEventScrub(r);
    return c ? [{ id: r.id, eventName: r.eventName, ...c }] : [];
  });
  let changed = 0;
  let unclassified = 0;
  const unclassifiedNames: string[] = [];
  for (let i = 0; i < changes.length; i += UPDATE_CHUNK) {
    const chunk = changes.slice(i, i + UPDATE_CHUNK);
    const values = sql.join(
      chunk.map((c) => sql`(${c.id}::uuid, ${c.message}::text, ${c.metadata ? JSON.stringify(c.metadata) : null}::jsonb)`),
      sql`, `,
    );
    // The scope again in the WHERE: a row linked or re-dated meanwhile is never touched.
    const done = await db.execute(sql`
      UPDATE events AS e
      SET message = COALESCE(v.msg, e.message),
          metadata = COALESCE(v.m, e.metadata)
      FROM (VALUES ${values}) AS v(id, msg, m)
      WHERE e.id = v.id AND e.user_id IS NULL AND e.created_at < ${ORPHAN_EVENTS_CUTOFF.toISOString()}::timestamptz
      RETURNING e.id::text AS id`);
    const doneIds = new Set((Array.isArray(done) ? done : (done as { rows: unknown[] }).rows).map((r) => String((r as { id: unknown }).id)));
    changed += doneIds.size;
    for (const c of chunk) {
      if (!c.unclassified || !doneIds.has(c.id)) continue;
      unclassified++;
      unclassifiedNames.push(c.eventName);
    }
  }
  return { state: "scrubbed", changed, unclassified, remaining: await countOrphanCandidates(), unclassifiedNames };
}

const errorClass = (e: unknown) => (e instanceof Error && /^[A-Za-z]{1,64}$/.test(e.name) ? e.name : "unknown");

/**
 * The seam trial-cleanup calls through (a test swaps `run`). The default runs
 * in ORPHAN_EVENTS_SCRUB_HOUR_UTC only, in the mode the env switch gives.
 */
export const orphanEventsScrubHook: { run: (now: Date) => Promise<OrphanEventsScrubResult> } = {
  run: async (now) => {
    if (now.getUTCHours() !== ORPHAN_EVENTS_SCRUB_HOUR_UTC) return { state: "skipped" };
    return runOrphanEventsScrub(parseOrphanEventsScrubSwitch(process.env.ORPHAN_EVENTS_SCRUB));
  },
};

/** Never throws: a failure is one admin event and a "failed" state. */
export async function orphanEventsScrubSafely(now: Date): Promise<OrphanEventsScrubResult> {
  try {
    return await orphanEventsScrubHook.run(now);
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
