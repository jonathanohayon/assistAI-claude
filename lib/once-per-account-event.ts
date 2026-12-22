// ONE event per account, counted from a live call. Not awaited by the call and
// never rejects: a failure changes nothing on it.

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";

/** Index events_user_event_created_idx (user_id, event). */
export async function eventWritten(userId: string, event: string): Promise<boolean> {
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.event, event)))
    .limit(1);
  return rows.length > 0;
}

/**
 * `known`: accounts whose row was SEEN in the table (no more query for them);
 * an insert alone doesn't count, logEvent hides its failures. `busy`: a check
 * under way (two calls at once write one event). Both per process: two web
 * instances receiving an account's first calls together could each write one.
 */
export function oncePerAccount(deps: {
  label: string;
  alreadyWritten: (userId: string) => Promise<boolean>;
  write: (userId: string) => Promise<void>;
}): (userId: string) => Promise<void> {
  const known = new Set<string>();
  const busy = new Set<string>();
  return async (userId) => {
    if (known.has(userId) || busy.has(userId)) return;
    busy.add(userId);
    try {
      if (await deps.alreadyWritten(userId)) known.add(userId);
      else await deps.write(userId);
    } catch (e) {
      console.error(`[${deps.label}] not counted:`, (e as Error)?.name ?? "error");
    } finally {
      busy.delete(userId);
    }
  };
}
