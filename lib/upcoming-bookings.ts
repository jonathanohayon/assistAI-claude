// How many of the account's future appointments were booked by the agent
// (GET /api/account/time-zone?bookings=1). SERVER-ONLY.
//
// Changing the account's zone doesn't move them: they keep their instant, so
// they are SHOWN at another hour than the one the client was told. The
// settings screen warns with this number.
//
// Only the agent's own bookings: each one left a book_success event with its
// calendar id. What the owner typed in Google is never counted (its hour is
// already right), even with a client's number in it.

import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { getTenantGoogleClients } from "@/lib/google";

/** The whole read, token included: past it the answer is null. */
export const BOOKINGS_READ_MS = 5_000;
const AHEAD_MS = 365 * 24 * 60 * 60_000;
/** Google's largest page. More events than that in a year: null, never a partial count. */
const PAGE = 2500;

/** How many of these calendar ids the agent booked for this account: one number, nothing else of the events. */
export async function countAgentBookings(userId: string, ids: string[]): Promise<number | null> {
  if (!ids.length) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(DISTINCT ${events.metadata}->>'eventId')::int` })
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.event, "book_success"), inArray(sql`${events.metadata}->>'eventId'`, ids)));
  return row?.n ?? null;
}

async function read(userId: string, now: number, limitMs: number): Promise<number | null> {
  const g = await getTenantGoogleClients(userId);
  if (!g) return null;
  const { data } = await g.calendar.events.list(
    {
      calendarId: g.calendarId,
      timeMin: new Date(now).toISOString(),
      timeMax: new Date(now + AHEAD_MS).toISOString(),
      singleEvents: true,
      maxResults: PAGE,
      fields: "items(id,start/dateTime),nextPageToken",
    },
    { timeout: limitMs },
  );
  if (data.nextPageToken) return null;
  // timeMin is on the END: one going on now is not upcoming. All-day events have no hour.
  return countAgentBookings(userId, (data.items ?? []).filter((e) => e.id && Date.parse(e.start?.dateTime ?? "") > now).map((e) => e.id as string));
}

/** The number, or null when it can't be known in time. Never throws. */
export async function upcomingAgentBookings(userId: string, now = Date.now(), limitMs = BOOKINGS_READ_MS): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), limitMs)));
  try {
    return await Promise.race([read(userId, now, limitMs).catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}
