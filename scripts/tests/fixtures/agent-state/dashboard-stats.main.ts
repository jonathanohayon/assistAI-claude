// FIXTURE for scripts/agent-state-db.sh: main's lib/dashboard-stats.ts as of
// a8041fb2 (#574, the last change to that file), copied verbatim below the
// marker line. The agent-state suite compares computeHeroStats' other fields
// byte for byte against THIS computeDashboardStats.
// It used to be read from the `origin/main` git ref at test time. #367's
// lesson: a suite that asserts about main depends on the remote's state, and
// goes red (or stops proving anything) once a PR merges. A committed copy
// does not move. To re-record after a deliberate change to the home KPIs,
// keep this header, replace everything below the marker with
// `git show <commit>:lib/dashboard-stats.ts`, and update the commit above.
// ---- verbatim copy below ----
// Home KPIs for one tenant, shared by /dashboard and the admin tenant view
// (/admin/users/[userId]) so both show the same numbers. SERVER-ONLY.

import { and, eq, gte, sql } from "drizzle-orm";

import type { DashboardStats } from "@/app/[locale]/dashboard/config/types";
import { bookingRate, callSecondsSql } from "@/lib/call-stats";
import { db } from "@/lib/db";
import { realCallOnly } from "@/lib/calls/is-test";
import { calls, events } from "@/lib/db/schema";

/**
 * Durations: real calls.duration_seconds when recorded, else the historical
 * 6 s/bubble estimate. Bookings: `book_success` events attributed to the
 * tenant (no longer a keyword regex on the summary, which flagged 212 of 223
 * prod calls). Conversion = bookings ÷ calls. `rdvSince` = first attributed
 * booking, so the UI can say "since <date>": attribution starts at deploy,
 * older bookings can't be tied to a tenant.
 * Test sessions (calls.is_test): never a call (calls today, conversion,
 * average duration); their minutes count in minutesThisMonth.
 */
export async function computeDashboardStats(userId: string): Promise<DashboardStats> {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

  const [[todayRow], [monthRow], [totalRow], [bookingRow]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(calls)
      .where(and(eq(calls.userId, userId), gte(calls.createdAt, startOfToday), realCallOnly())),
    db
      .select({ totalSeconds: sql<number>`coalesce(sum(${callSecondsSql}), 0)::int` })
      .from(calls)
      .where(and(eq(calls.userId, userId), gte(calls.createdAt, startOfMonth))),
    db
      .select({
        count: sql<number>`count(*)::int`,
        avgSeconds: sql<number>`coalesce(avg(${callSecondsSql}), 0)::float`,
      })
      .from(calls)
      .where(and(eq(calls.userId, userId), realCallOnly())),
    db
      .select({
        count: sql<number>`count(*)::int`,
        since: sql<string | null>`to_char(min(${events.createdAt}), 'YYYY-MM-DD')`,
      })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.event, "book_success"))),
  ]);

  const total = totalRow?.count ?? 0;
  const bookings = bookingRow?.count ?? 0;
  return {
    callsToday: todayRow?.count ?? 0,
    conversion: bookingRate(bookings, total),
    avgSeconds: Math.round(totalRow?.avgSeconds ?? 0),
    rdv: bookings,
    rdvSince: bookingRow?.since ?? null,
    minutesThisMonth: Math.round((monthRow?.totalSeconds ?? 0) / 60),
  };
}
