// Test double for @/lib/db: no connection, ever. Every chain is recorded
// (db.select / db.insert / db.update / db.execute ...). A select resolves to
// the session user's row from the shared state; an insert ... returning
// resolves to a fake order id; a transaction runs its callback on the same
// double; anything else resolves to [].
import { record, state } from "./state";

function chain(kind: string): unknown {
  const steps: string[] = [];
  const result = () => {
    if (kind === "select") {
      const uid = state().session?.user.id;
      const row = uid ? state().users[uid] : undefined;
      return row ? [row] : [];
    }
    if (kind === "insert") return [{ id: "00000000-0000-4000-8000-0000000000aa" }];
    return [];
  };
  const proxy: unknown = new Proxy(function () {}, {
    get(_t, prop) {
      if (prop === "then") {
        return (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, ko);
      }
      return (...args: unknown[]) => {
        steps.push(String(prop));
        record(`db.${kind}.${String(prop)}`, ...args);
        return proxy;
      };
    },
  });
  return proxy;
}

export const db: unknown = new Proxy(
  {},
  {
    get(_t, prop) {
      if (prop === "transaction") return (run: (tx: unknown) => unknown) => run(db);
      return (...args: unknown[]) => {
        record(`db.${String(prop)}`, ...args);
        return chain(String(prop));
      };
    },
  },
);
export const schema = {};
