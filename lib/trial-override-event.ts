// The ADMIN'S FRESH TRIAL marker (lib/trial-override.ts), SERVER-ONLY: the
// event trial_override_granted of an account is the LATEST TRIAL START. Two
// counts restart from it, so a fresh trial is really fresh:
//   - the trial's number lifetime (lib/connectors/number-entitlement.ts
//     entitlementCounts): ONE more number;
//   - the trial MINUTES (lib/agent/session-config/trial-gate.ts
//     signupTrialSecondsUsed: the call gate, the minutes pause of the
//     trial-cleanup cron, the billing display).
// No such event → '-infinity': every row counts, exactly as before.

import { sql, type SQL, type Column } from "drizzle-orm";

import { events } from "@/lib/db/schema";

export const TRIAL_OVERRIDE_EVENT = "trial_override_granted";

/** SQL: `col` is after the account's latest fresh trial (always true without one). */
export function afterLatestTrialOverrideSql(col: Column, userId: string): SQL {
  return sql`${col} > coalesce((SELECT max(${events.createdAt}) FROM ${events} WHERE ${events.userId} = ${userId} AND ${events.event} = ${TRIAL_OVERRIDE_EVENT}), '-infinity'::timestamptz)`;
}
