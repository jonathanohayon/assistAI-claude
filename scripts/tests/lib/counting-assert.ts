// node:assert/strict that counts every assertion it runs, so a suite can
// print its OWN pass count ("<suite>: N checks passed"): a pass with no
// count is not a pass (team rule 10/12). Drop-in: every method and the
// callable form behave exactly as node's; only a counter is added.
import base from "node:assert/strict";

let count = 0;

export const assertCount = () => count;

export const assert: typeof base = new Proxy(base, {
  apply(target, thisArg, args) {
    count++;
    return Reflect.apply(target as (...a: unknown[]) => unknown, thisArg, args);
  },
  get(target, prop, receiver) {
    const v = Reflect.get(target, prop, receiver);
    if (typeof v !== "function" || prop === "AssertionError") return v;
    return (...args: unknown[]) => {
      count++;
      return (v as (...a: unknown[]) => unknown).apply(target, args);
    };
  },
});

export default assert;
