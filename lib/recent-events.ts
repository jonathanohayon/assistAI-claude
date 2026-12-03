// The one query that reads recent app_events, newest first — SERVER-ONLY.
// Shared by GET /api/admin/internal-recent-events (INTERNAL_SECRET) and
// GET /api/admin/alerts (admin session), so both read the table the same way.

import { and, desc, gt, inArray, SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";

export type RecentEventsFilter = {
  /** Only rows strictly after this instant. */
  since?: Date | null;
  sources?: string[] | null;
  levels?: string[] | null;
  /** Event names (events.event). */
  names?: string[] | null;
  /** Extra conditions a caller adds (e.g. a metadata filter). */
  extra?: SQL[];
  limit: number;
};

export async function queryRecentEvents(f: RecentEventsFilter) {
  const conditions: SQL[] = [];
  if (f.since && !Number.isNaN(f.since.getTime())) {
    conditions.push(gt(events.createdAt, f.since));
  }
  if (f.sources && f.sources.length > 0) {
    conditions.push(inArray(events.source, f.sources));
  }
  if (f.levels && f.levels.length > 0) {
    conditions.push(inArray(events.level, f.levels as ("info" | "warn" | "error")[]));
  }
  if (f.names && f.names.length > 0) {
    conditions.push(inArray(events.event, f.names));
  }
  if (f.extra) conditions.push(...f.extra);

  const where = conditions.length > 0 ? and(...conditions) : undefined;
  return db
    .select()
    .from(events)
    .where(where)
    .orderBy(desc(events.createdAt))
    .limit(f.limit);
}
