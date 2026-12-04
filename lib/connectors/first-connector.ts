// Which connector is the account's FIRST one: the oldest LIVE row in the
// database's own order, ORDER BY created_at, id. The ONE pick shared by the
// server's first-connector delete lock (lib/connectors/write.ts deleteConnector
// -> 409 first_connector_active) and the vox billing page's "included" agent.
//
// The ORDER is the database's, never recomputed here: created_at is a
// microsecond timestamp and a JS Date keeps milliseconds, so two rows created
// within the same millisecond compare equal in JS but not in Postgres (V9's
// first version re-sorted in JS and could disagree with the lock's SQL: a
// flaky connectors-write DB test, 04/12). Callers MUST pass rows read with
// ORDER BY created_at, id (both callers do; a test pins it). Pure, zero
// imports. A soft-deleted row (deletedAt set) is never the first one.

export type FirstConnectorRow = { id: string; deletedAt?: Date | string | null };

/** The id of the first live row of rows ALREADY in SQL order (created_at, id), or null. */
export function firstConnectorId(rowsInSqlOrder: readonly FirstConnectorRow[]): string | null {
  for (const r of rowsInSqlOrder) if (r.deletedAt == null) return r.id;
  return null;
}
