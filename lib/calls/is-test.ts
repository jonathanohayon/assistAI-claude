// A TEST SESSION is a marked calls row (calls.is_test, migration 0076): the
// worker's calls/end body `isTest: true` (lib/call-end-body.ts) inserts the
// row with its duration, engine and connector, an EMPTY transcript and
// summary, and nothing else runs (app/api/calls/end/route.ts).
//
// THE RULE, per reader of `calls`:
//   - anything that counts or shows CALLS (a number of calls, a call list, a
//     call detail, the last call, call KPIs, the digests' call counts)
//     EXCLUDES tests: `is_test = false` (realCallOnly / REAL_CALL_SQL below);
//   - anything that counts MINUTES or COST (the sign-up trial gate and its
//     cleanup cron, products usage and the usage warnings, pending overage,
//     finance) INCLUDES them: those readers are unchanged.
// The full reader table (file, counts / excludes) is in the PR that added
// the column; scripts/tests/calls-is-test-db.test.ts checks each reader.

import { eq, sql } from "drizzle-orm";

import { calls } from "@/lib/db/schema";

/** Drizzle condition: a real call (not a test session). */
export const realCallOnly = () => eq(calls.isTest, false);

/** Raw-SQL condition on a `calls c` alias: a real call (not a test session). */
export const REAL_CALL_SQL = sql.raw("c.is_test = false");

/** count(*) of the real calls only, for an aggregate that also sums every row's seconds. */
export const realCallCountSql = () => sql<number>`(count(*) FILTER (WHERE ${calls.isTest} = false))::int`;
