// Counts the accounts whose stored greeting is one of our old defaults
// (lib/old-default-greetings.ts, treated as « Automatique »): ONE admin-only
// event per account, written from the call payload only
// (LIVE_INBOUND_EFFECTS), never from the dry run, the settings or the recording.
// Not awaited by the call and never rejects: a failure changes nothing on it.
// No text, no name, nor which default it was.

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

export const OLD_DEFAULT_GREETING_EVENT = "old_default_greeting_replaced";

export interface OldDefaultGreetingDeps {
  alreadyWritten: (userId: string) => Promise<boolean>;
  logEvent: typeof logEvent;
}

const LIVE: OldDefaultGreetingDeps = {
  // Index events_user_event_created_idx (user_id, event).
  alreadyWritten: async (userId) => {
    const rows = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.event, OLD_DEFAULT_GREETING_EVENT)))
      .limit(1);
    return rows.length > 0;
  },
  logEvent,
};

/**
 * `known`: accounts whose row was SEEN in the table (no more query for them);
 * an insert alone doesn't count, logEvent hides its failures. `busy`: a check
 * under way (two calls at once write one event). Both per process: two web
 * instances receiving an account's first calls together could each write one.
 */
export function oldDefaultGreetingNoter(deps: OldDefaultGreetingDeps = LIVE): (userId: string) => Promise<void> {
  const known = new Set<string>();
  const busy = new Set<string>();
  return async (userId) => {
    if (known.has(userId) || busy.has(userId)) return;
    busy.add(userId);
    try {
      if (await deps.alreadyWritten(userId)) known.add(userId);
      else {
        await deps.logEvent({
          source: "tenant",
          event: "old_default_greeting_replaced",
          message: "Old default greeting treated as automatic",
          userId,
        });
      }
    } catch (e) {
      console.error("[old-default-greeting] not counted:", (e as Error)?.name ?? "error");
    } finally {
      busy.delete(userId);
    }
  };
}

export const noteOldDefaultGreeting = oldDefaultGreetingNoter();
