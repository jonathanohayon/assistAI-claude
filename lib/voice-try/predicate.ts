// The SQL side of the try account's ONE predicate (issue #669): imports
// drizzle and the fixed ids only, so every reader can use it without loading
// the account's ensure (lib/voice-try/account.ts re-exports it).
import { sql, type AnyColumn, type SQL } from "drizzle-orm";

import { TRY_ACCOUNT_ID } from "@/lib/voice-try/ids";

/**
 * SQL: `column` is NOT the vox try account. IS DISTINCT FROM, so a NULL user
 * id (an event without an account) is kept, as without the predicate.
 */
export function notTryAccount(column: AnyColumn | SQL): SQL {
  return sql`${column} IS DISTINCT FROM ${TRY_ACCOUNT_ID}::uuid`;
}
