// Test double for @/lib/db (scripts/tests/events-intake-write.test.ts): no
// connection, ever. db.insert(table).values(row) records the row the REAL
// lib/logger.ts writes; db.transaction runs the REAL once-per-day store
// (lib/voice/fallback-event.ts LIVE_FALLBACK_STORE): its advisory lock is a
// no-op, its "already written today?" select answers [] (the in-process memo
// is what dedups inside one test process), its insert is recorded too.
// Anything else fails.
export * as schema from "../../../../lib/db/schema";

export type WrittenRow = { table: unknown; row: Record<string, unknown>; via: "db" | "tx" };
const g = globalThis as unknown as { __intakeRows?: WrittenRow[] };
export function writtenRows(): WrittenRow[] {
  g.__intakeRows ??= [];
  return g.__intakeRows;
}

const refuse = (what: string) => () => {
  throw new Error(`mock db: ${what} is not expected in this test`);
};

/** select().from().where().limit() → [] (nothing written yet today). */
function emptySelect() {
  const c: Record<string, unknown> = {
    from: () => c,
    where: () => c,
    limit: () => c,
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve([]).then(ok, ko),
  };
  return c;
}

const insertInto = (via: WrittenRow["via"]) => (table: unknown) => ({
  values: async (row: Record<string, unknown>) => {
    writtenRows().push({ table, row, via });
  },
});

const tx = {
  execute: async () => [],
  select: () => emptySelect(),
  insert: insertInto("tx"),
};

export const db = {
  insert: insertInto("db"),
  transaction: async <T>(fn: (t: typeof tx) => Promise<T>): Promise<T> => fn(tx),
  select: refuse("select"),
  update: refuse("update"),
  delete: refuse("delete"),
  execute: refuse("execute"),
};
