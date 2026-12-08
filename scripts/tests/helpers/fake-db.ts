// Test-only stand-in for "@/lib/db" (no Postgres at all), mapped in by the
// wire harness's test tsconfig (scripts/tests/wire-words.test.ts), never
// imported by the app. Every query builder chain resolves through ONE
// programmable handler that sees the operation and its table, so a test can
// answer reads with mock rows or make one query fail the way drizzle fails
// (a DrizzleQueryError: "Failed query: <SQL>\nparams: <params>").

import { DrizzleQueryError, getTableName, type Table } from "drizzle-orm";

import * as schema from "../../../lib/db/schema";

export type FakeOp = {
  kind: "select" | "insert" | "update" | "delete" | "execute";
  table: string | null;
  /** Values passed to insert().values() / update().set(), when any. */
  values?: unknown;
  /** The condition passed to where(), when any (a drizzle SQL object). */
  whereArg?: unknown;
};
export type FakeHandler = (op: FakeOp) => unknown[] | Promise<unknown[]>;

const ops: FakeOp[] = [];
let handler: FakeHandler = () => [];

/** Sets how every query resolves (rows, or throw). */
export function setFakeDb(h: FakeHandler): void {
  handler = h;
}
/** Every operation seen since the last reset. */
export function fakeDbOps(): FakeOp[] {
  return ops;
}
export function resetFakeDbOps(): void {
  ops.length = 0;
}

/** The error drizzle-orm 0.45 throws on a failed query (same class, same message shape). */
export function drizzleQueryError(sql: string, params: unknown[]): Error {
  return new DrizzleQueryError(sql, params, new Error('relation "users" does not exist'));
}

const tableName = (t: unknown): string | null => {
  try {
    return getTableName(t as Table);
  } catch {
    return null;
  }
};

function chain(op: FakeOp): unknown {
  let settled: Promise<unknown[]> | null = null;
  const run = () => {
    if (!settled) {
      ops.push(op);
      settled = Promise.resolve().then(() => handler(op));
    }
    return settled;
  };
  const target = function () {} as unknown as Record<string | symbol, unknown>;
  const proxy: unknown = new Proxy(target, {
    get(_t, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => run().then(ok, ko);
      if (prop === "catch") return (ko: (e: unknown) => unknown) => run().catch(ko);
      if (prop === "finally") return (f: () => void) => run().finally(f);
      return (...args: unknown[]) => {
        if (prop === "from" || prop === "leftJoin" || prop === "innerJoin") {
          if (prop === "from" && !op.table) op.table = tableName(args[0]);
        }
        if (prop === "values" || prop === "set") op.values = args[0];
        if (prop === "where") op.whereArg = args[0];
        return proxy;
      };
    },
  });
  return proxy;
}

export const db = {
  select: () => chain({ kind: "select", table: null }),
  selectDistinct: () => chain({ kind: "select", table: null }),
  insert: (t: unknown) => chain({ kind: "insert", table: tableName(t) }),
  update: (t: unknown) => chain({ kind: "update", table: tableName(t) }),
  delete: (t: unknown) => chain({ kind: "delete", table: tableName(t) }),
  execute: () => chain({ kind: "execute", table: null }),
  transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db),
};

export { schema };
