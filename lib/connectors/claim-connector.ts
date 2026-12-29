// Which connector a number claim belongs to (connector_number_claims), the
// ONE place that knows the two storage forms. SERVER-ONLY (the SQL helpers
// read the schema), no DB access of its own.
//
//   - new rows (migration 0070 on): idempotency_key = the client key ONLY,
//     connector_id = the connector, both written by the claim's insert;
//   - old rows (before 0070: only the admin's real-purchase test made them):
//     idempotency_key = "<client key>:<connectorId>", connector_id NULL;
//   - a B5 claim made before the link: idempotency_key = the client key,
//     connector_id NULL → linked to no connector.
//
// No backfill (migrations add only): the old rows stay as they are and are
// read through this module. Nothing else may parse a stored key (a source
// guard in scripts/tests/connector-numbers.test.ts).

import { and, eq, isNull, like, or, sql, type SQL } from "drizzle-orm";

import { connectorNumberClaims } from "@/lib/db/schema";

const SEP = ":";

/** The old stored key form "<client key>:<connectorId>" (tests build old rows with it). */
export const oldLinkedKey = (key: string, connectorId: string) => `${key}${SEP}${connectorId}`;

/**
 * The connector a claim row belongs to: connector_id, else the one in the
 * old key form, else null (a claim linked to no connector). Pure.
 */
export function claimConnectorId(row: { connectorId: string | null; idempotencyKey: string }): string | null {
  if (row.connectorId) return row.connectorId;
  const i = row.idempotencyKey.indexOf(SEP);
  return i < 0 ? null : row.idempotencyKey.slice(i + 1) || null;
}

/** The key of a deleted account's rows (one random id each): it names nobody, and links to no connector. */
const DELETED_KEY = "deleted-";
export const deletedAccountKeySql = (): SQL => sql`${DELETED_KEY} || gen_random_uuid()`;
export const ofDeletedAccount = (row: { idempotencyKey: string }): boolean => row.idempotencyKey.startsWith(DELETED_KEY);
export const ofDeletedAccountSql = (): SQL => like(connectorNumberClaims.idempotencyKey, `${DELETED_KEY}%`);

/** SQL: this account's claims made with this client key, in either form. */
export function claimKeyWhere(userId: string, key: string): SQL {
  const C = connectorNumberClaims;
  return and(eq(C.userId, userId), or(eq(C.idempotencyKey, key), like(C.idempotencyKey, `${key}${SEP}%`)))!;
}

/** SQL: the claims belonging to this connector (the column, or the old key form on a NULL column). */
export function claimForConnectorWhere(connectorId: string): SQL {
  const C = connectorNumberClaims;
  return or(eq(C.connectorId, connectorId), and(isNull(C.connectorId), like(C.idempotencyKey, `%${SEP}${connectorId}`)))!;
}

/** SQL: true for a claim linked to no connector (claimConnectorId(row) === null). */
export function claimUnlinkedSql(): SQL {
  const C = connectorNumberClaims;
  return sql`(${C.connectorId} IS NULL AND position(':' in ${C.idempotencyKey}) = 0)`;
}
