// The campaign TEST CALL's contact (POST /api/dashboard/campaigns/[id]/test-call).
// The route writes one campaign_contacts row per test call, recognised by
// ONE marker: vars.__test = "true" (no column). That contact is dialled once,
// by the test call, and never again by the campaign:
//   - campaign-result: it never takes the retry branch (isTestContact);
//   - status start (relaunch): it is left out of the re-queue (notTestContactSql).
// The marker's writer and both readers use this file, so they cannot drift.
// An import drops a column of that name (validateContacts, lib/campaigns/validate.ts).
// Pure (no DB access). Totals, lists and counts do not look at the marker.

import { sql, type SQL } from "drizzle-orm";

import { TEST_CONTACT_VAR } from "@/lib/campaigns/constants";

export { TEST_CONTACT_VAR };
export const TEST_CONTACT_VALUE = "true";

/** The vars a test call's contact is written with. A fresh object each call. */
export function testContactVars(): Record<string, string> {
  return { [TEST_CONTACT_VAR]: TEST_CONTACT_VALUE };
}

/** True for a contact written by a test call (its `vars` as stored). */
export function isTestContact(vars: unknown): boolean {
  return (
    !!vars &&
    typeof vars === "object" &&
    !Array.isArray(vars) &&
    (vars as Record<string, unknown>)[TEST_CONTACT_VAR] === TEST_CONTACT_VALUE
  );
}

/**
 * SQL condition on campaign_contacts: the row is NOT a test contact. Same
 * rule as isTestContact (a missing key, another value or a non-object vars →
 * not a test contact). `vars` is unqualified: for a statement whose only
 * table with that column is campaign_contacts. Both constants are fixed
 * identifiers of this file, never input.
 */
export function notTestContactSql(): SQL {
  return sql.raw(`(vars->>'${TEST_CONTACT_VAR}') IS DISTINCT FROM '${TEST_CONTACT_VALUE}'`);
}
