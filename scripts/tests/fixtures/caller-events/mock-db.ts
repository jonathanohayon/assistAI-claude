// Test double for @/lib/db (scripts/tests/caller-events-user-id-route.test.ts):
// no connection, ever. db.insert(table).values(row) records the row the REAL
// lib/logger.ts would write; any other DB call fails (the routes under test
// reach the DB only through logEvent: their caller lookups are swapped in
// lib/google.ts agentCallerDeps).
export * as schema from "../../../../lib/db/schema";

export type WrittenRow = { table: unknown; row: Record<string, unknown> };
const g = globalThis as unknown as { __callerEventRows?: WrittenRow[] };
export function writtenRows(): WrittenRow[] {
  g.__callerEventRows ??= [];
  return g.__callerEventRows;
}

const refuse = (what: string) => () => {
  throw new Error(`mock db: ${what} is not expected in this test`);
};

export const db = {
  insert: (table: unknown) => ({
    values: async (row: Record<string, unknown>) => {
      writtenRows().push({ table, row });
    },
  }),
  select: refuse("select"),
  update: refuse("update"),
  delete: refuse("delete"),
  execute: refuse("execute"),
  transaction: refuse("transaction"),
};
