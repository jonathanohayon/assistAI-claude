// "Is this campaign inside its call hours now?" as ONE SQL condition, shared
// by the claim (lib/campaigns/claim.ts) and the dry run (dispatch.ts), so the
// dry run counts exactly what the claim would take. SERVER-ONLY.

import { sql, type SQL } from "drizzle-orm";

/** Condition: the campaign's (alias `c`) timezone is a name or abbreviation Postgres knows. NULL when it has none. */
function knownTimezoneSql(): SQL {
  return sql`lower(c.call_window->>'timezone') IN (
          SELECT lower(name) FROM pg_catalog.pg_timezone_names
          UNION ALL SELECT lower(abbrev) FROM pg_catalog.pg_timezone_abbrevs
        )`;
}

/**
 * Condition on a `campaigns` row aliased `c`: its timezone is unusable (or
 * missing), so inCallHoursSql never holds and it is not dialled. The
 * dispatcher logs these with the reason "invalid_timezone".
 */
export function unusableTimezoneSql(): SQL {
  return sql`(${knownTimezoneSql()}) IS NOT TRUE`;
}

/**
 * Condition on a `campaigns` row aliased `c`: true inside its call hours,
 * read in the campaign's own timezone; not true otherwise.
 *
 * The call hours are only evaluated for a timezone Postgres knows by name
 * or abbreviation (any letter case, as AT TIME ZONE reads it). AT TIME ZONE
 * raises on any other text, and that error used to fail the whole
 * statement: one bad campaign stopped the claim of every campaign of every
 * account. Such a campaign is simply outside its hours (never dialled at
 * guessed hours, same as isInCallWindow in live.ts). CASE, not AND: only
 * CASE guarantees the hours are not evaluated when the test fails. The
 * zone list is an uncorrelated sub-select, read at most once per statement
 * (pg_timezone_names is a slow view: never join it per row). A POSIX-style
 * spec ("UTC+2") is in neither list: outside its hours.
 */
export function inCallHoursSql(): SQL {
  return sql`CASE WHEN ${knownTimezoneSql()} THEN
          EXTRACT(DOW FROM (now() AT TIME ZONE (c.call_window->>'timezone')))::int
            IN (SELECT jsonb_array_elements_text(c.call_window->'days')::int)
          AND EXTRACT(HOUR FROM (now() AT TIME ZONE (c.call_window->>'timezone')))::int
            >= (c.call_window->>'startHour')::int
          AND EXTRACT(HOUR FROM (now() AT TIME ZONE (c.call_window->>'timezone')))::int
            < (c.call_window->>'endHour')::int
        ELSE false END`;
}
