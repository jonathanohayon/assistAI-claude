// Test double for @/lib/db (scripts/tests/connector-release-failure-codes.test.ts):
// no connection, ever. A select from connector_number_claims answers the
// planted claim (globalThis.__releaseClaim), a select from users answers the
// account (it still exists), an update ... returning answers []; an insert
// records the row the REAL lib/logger.ts writes. Anything else fails.
import * as schema from "../../../../lib/db/schema";

export { schema };

export type WrittenRow = { table: unknown; row: Record<string, unknown> };
const g = globalThis as unknown as { __releaseRows?: WrittenRow[]; __releaseClaim?: Record<string, unknown> | null };
export function writtenRows(): WrittenRow[] {
  g.__releaseRows ??= [];
  return g.__releaseRows;
}
export function setClaim(claim: Record<string, unknown> | null): void {
  g.__releaseClaim = claim;
}

const refuse = (what: string) => () => {
  throw new Error(`mock db: ${what} is not expected in this test`);
};

/** A drizzle-like chain: every builder method returns it; awaiting it answers the rows of `kind` on its table. */
function chain(kind: "select" | "update", initial?: unknown) {
  let table: unknown = initial;
  const c: Record<string, unknown> = {
    from: (t: unknown) => ((table = t), c),
    where: () => c,
    limit: () => c,
    orderBy: () => c,
    set: () => c,
    returning: () => c,
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
      let v: unknown[];
      try {
        v = rowsFor(kind, table);
      } catch (e) {
        return Promise.reject(e).then(ok, ko);
      }
      return Promise.resolve(v).then(ok, ko);
    },
  };
  return c;
}
function rowsFor(kind: "select" | "update", table: unknown): unknown[] {
  if (kind === "update") {
    if (table === schema.connectorNumberClaims) return [];
    throw new Error("mock db: update of an unexpected table");
  }
  if (table === schema.connectorNumberClaims) return g.__releaseClaim ? [g.__releaseClaim] : [];
  if (table === schema.users) return g.__releaseClaim ? [{ id: g.__releaseClaim.userId }] : [];
  throw new Error("mock db: select from an unexpected table");
}

export const db = {
  select: () => chain("select"),
  update: (t: unknown) => chain("update", t),
  insert: (table: unknown) => ({
    values: async (row: Record<string, unknown>) => {
      writtenRows().push({ table, row });
    },
  }),
  delete: refuse("delete"),
  // number-claims.ts heldElsewhere: no other row holds the number.
  execute: async () => [{ number: false, line: false }],
  transaction: refuse("transaction"),
};
