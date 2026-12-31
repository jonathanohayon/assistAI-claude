// What a contact of a campaign says of its calls, worked out when it is read:
// one rule, for the counts of a campaign and for any answer about its
// contacts. Conditions on the row `alias` of campaign_contacts. SERVER-ONLY.

import { sql, type SQL } from "drizzle-orm";

import { stuckContactSql } from "@/lib/campaigns/release";

/** A claimed one still waits. */
export const waitingSql = (alias: string): SQL => sql`(${sql.raw(alias)}.status IN ('queued', 'claimed'))`;

/** The tries made. The row of a claimed one counts one more. */
export const triesSql = (alias: string): SQL => {
  const a = sql.raw(alias);
  return sql`(CASE WHEN ${a}.status = 'claimed' THEN greatest(${a}.attempts - 1, 0) ELSE ${a}.attempts END)`;
};

/** For 90 minutes at most since its last news (lib/campaigns/release.ts). */
export const inCallSql = (alias: string): SQL => {
  const a = sql.raw(alias);
  return sql`(${a}.status = 'calling' AND ${a}.call_state <> '' AND NOT ${stuckContactSql(alias)})`;
};

/** The reason, in the app's answers, of a contact whose last try has no result. */
export const NO_RESULT = "no_result";
/**
 * True for such a contact, however its last try ended. A result is a
 * campaign_calls row, dated as the contact's end or after it.
 */
export const noResultSql = (alias: string): SQL => {
  const a = sql.raw(alias);
  return sql`(${stuckContactSql(alias)} OR (${a}.status = 'failed' AND ${a}.call_state = 'ended'
    AND NOT EXISTS (SELECT 1 FROM campaign_calls result WHERE result.contact_id = ${a}.id AND result.created_at >= ${a}.call_state_at)))`;
};
