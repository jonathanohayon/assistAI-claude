// lib/db/retry-lock-conflict.ts: which errors run a transaction again, how
// many times, with which waits. Pure (no database, no timer).
import assert from "node:assert/strict";

import { LOCK_RETRY_WAITS_MS, isLockConflict, retryOnLockConflict } from "../../lib/db/retry-lock-conflict";

const pg = (code: string) => Object.assign(new Error("mock"), { code });
const wrapped = (code: string) => new Error("Failed query", { cause: pg(code) });

async function main() {
  for (const code of ["40P01", "40001"]) {
    assert.equal(isLockConflict(pg(code)), true, code);
    assert.equal(isLockConflict(wrapped(code)), true, `${code} inside drizzle's error`);
  }
  for (const e of [pg("23505"), pg("55P03"), pg("57014"), wrapped("23503"), new Error("deadlock detected"), Object.assign(new Error("mock"), { code: 40001 }), "40P01", null, undefined]) {
    assert.equal(isLockConflict(e), false, String(e));
  }
  const loop = new Error("a") as Error & { cause?: unknown };
  loop.cause = loop;
  assert.equal(isLockConflict(loop), false, "a cause that points at itself ends");

  const told: string[] = [];
  const play = async (errors: unknown[]) => {
    const waits: number[] = [];
    told.length = 0;
    let tries = 0;
    const out = await retryOnLockConflict(
      async () => {
        const e = errors[tries++];
        if (e) throw e;
        return "done";
      },
      async (ms) => void waits.push(ms),
      (failed, code) => void told.push(`${failed} ${code}`),
    ).then(
      (v) => ({ v }),
      (e: unknown) => ({ e }),
    );
    return { out, tries, waits };
  };
  assert.deepEqual(await play([]), { out: { v: "done" }, tries: 1, waits: [] });
  assert.deepEqual(await play([pg("40P01"), wrapped("40001")]), { out: { v: "done" }, tries: 3, waits: [50, 150] });
  assert.deepEqual(told, ["1 40P01", "2 40001"], "each new try is told, with its code");
  const last = pg("40P01");
  assert.deepEqual(
    await play([pg("40P01"), pg("40P01"), pg("40P01"), last]),
    { out: { e: last }, tries: LOCK_RETRY_WAITS_MS.length + 1, waits: [...LOCK_RETRY_WAITS_MS] },
    "it gives up, with the last error",
  );
  const other = pg("23503");
  assert.deepEqual(await play([other]), { out: { e: other }, tries: 1, waits: [] }, "another error is thrown at once");
  assert.deepEqual(told, []);
  assert.deepEqual(await play([pg("40P01"), other]), { out: { e: other }, tries: 2, waits: [50] });
  console.log("ok: retry on a lock conflict only, 4 tries at most, the last error kept");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
