// Stands in for lib/db/index.ts under scripts/tests/lib/owner-readers-harness.ts.
// select on `events` → the seeded rows; on `users` → the session's own row;
// db.execute → the test's hook. Every select is recorded (see the harness).
import { Column, getTableColumns, getTableName, is, SQL, Table } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

import { state, type ProjectionRecord } from "./owner-readers-harness";

type Row = Record<string, unknown>;
const dialect = new PgDialect();

function propOf(col: Column): string | null {
  const t = col.table as Table;
  return Object.entries(getTableColumns(t) as Record<string, Column>).find(([, c]) => c === col)?.[0] ?? null;
}

function baseRows(table: Table | null): Row[] {
  if (!table) return [];
  const name = getTableName(table);
  const s = state();
  if (name === "events") return s.events;
  if (name === "users" && s.session) {
    return [{ id: s.session.id, email: "owner@example.com", role: s.session.admin ? "admin" : "user", emailVerified: new Date(0), subscriptionStatus: "trial_paused" }];
  }
  return [];
}

function project(rows: Row[], fields: Row | undefined): Row[] {
  if (!fields) return rows;
  return rows.map((r) => {
    const out: Row = {};
    for (const [alias, f] of Object.entries(fields)) {
      const prop = is(f, Column) ? propOf(f as Column) : null;
      out[alias] = prop ? r[prop] : null;
    }
    return out;
  });
}

interface ChainState {
  table: Table | null;
  fields?: Row;
  limit?: number;
}

function record(s: ChainState) {
  if (!s.table) return;
  const fields: ProjectionRecord["fields"] = s.fields
    ? Object.fromEntries(Object.entries(s.fields).map(([k, f]) => [k, is(f, Column) ? propOf(f as Column) : null]))
    : "whole-row";
  state().projections.push({ table: getTableName(s.table), fields });
}

function result(s: ChainState): Row[] {
  record(s);
  const rows = project(baseRows(s.table), s.fields);
  return s.limit !== undefined ? rows.slice(0, s.limit) : rows;
}

function chain(s: ChainState): unknown {
  const proxy: unknown = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(() => result(s)).then(ok, ko);
      if (prop === "catch" || prop === "finally") {
        return (...a: unknown[]) => (Promise.resolve().then(() => result(s)) as unknown as Record<string, (...x: unknown[]) => unknown>)[prop as string](...a);
      }
      if (typeof prop === "symbol") return undefined;
      return (...args: unknown[]) => {
        if (prop === "from" && is(args[0], Table)) s.table = args[0] as Table;
        if (prop === "limit" && typeof args[0] === "number") s.limit = args[0];
        return proxy;
      };
    },
  });
  return proxy;
}

const select = (fields?: unknown) => chain({ table: null, fields: fields as Row | undefined });
const noWrite = () => {
  throw new Error("owner readers harness: a reader must not write");
};

export const db: Record<string, unknown> = {
  select,
  selectDistinct: select,
  insert: noWrite,
  update: noWrite,
  delete: noWrite,
  execute: async (q: SQL) => {
    const text = is(q, SQL) ? dialect.sqlToQuery(q).sql : String(q);
    const rows = state().execute(text);
    return Object.assign([...rows], { rows });
  },
  transaction: async (fn: (tx: unknown) => unknown) => fn(db),
};
