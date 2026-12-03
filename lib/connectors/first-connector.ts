// Which connector is the account's FIRST one: the oldest LIVE row by
// created_at, ties broken by id (the order the list and the delete lock
// read: ORDER BY created_at, id). The ONE pick shared by the server's
// first-connector delete lock (lib/connectors/write.ts deleteConnector →
// 409 first_connector_active) and the vox billing page's "included" agent.
// Pure, client-safe, zero imports. A soft-deleted row (deletedAt set) is
// never the first one. Ids tie-break with a plain code-unit compare (a < b):
// Postgres orders uuids bytewise, which is lowercase hex string order (never
// localeCompare). created_at compares as a time value, never as a string.

export type FirstConnectorRow = { id: string; createdAt: Date | string; deletedAt?: Date | string | null };

const time = (d: Date | string) => (d instanceof Date ? d : new Date(d)).getTime();

/** The id of the oldest row (created_at, then id), or null with no row. */
export function firstConnectorId(rows: readonly FirstConnectorRow[]): string | null {
  let first: FirstConnectorRow | null = null;
  for (const r of rows) {
    if (r.deletedAt != null) continue;
    if (!first) {
      first = r;
      continue;
    }
    const dt = time(r.createdAt) - time(first.createdAt);
    if (dt < 0 || (dt === 0 && r.id < first.id)) first = r;
  }
  return first ? first.id : null;
}
