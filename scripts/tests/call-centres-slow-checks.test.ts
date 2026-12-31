// The limits of the check before a call, their pure parts: an answer that
// comes after the limit, what counts as a timeout, and the count of the
// contacts whose check keeps timing out. Plain `npm test`. Mock data only.

import assert from "node:assert/strict";

import { afterwards, isTimeout, TimedOut, within } from "../../lib/call-centres-api/check-limits";
import { afterTurn, hasSlowChecks, SLOW_CHECKS, SLOW_CHECKS_LIMIT } from "../../lib/call-centres-api/slow-checks";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

async function limits() {
  assert.equal(await within(200, async () => "yes"), "yes");
  await assert.rejects(within(200, async () => Promise.reject(new Error("its own"))), /its own/);
  const start = performance.now();
  await assert.rejects(within(50, () => new Promise(() => {})), TimedOut);
  assert.ok(performance.now() - start < 1_000);
  // Ready before the timer had its turn, yet after the limit: dropped.
  await assert.rejects(within(20, async () => busy(25)), TimedOut);
  // A step asked for after the limit is not taken.
  const steps: string[] = [];
  await assert.rejects(
    within(20, async (inTime) => {
      inTime();
      steps.push("before");
      await wait(40);
      inTime();
      steps.push("after");
    }),
    TimedOut,
  );
  await wait(60);
  assert.deepEqual(steps, ["before"]);

  for (const code of ["55P03", "57014"]) assert.ok(isTimeout(new Error("query", { cause: Object.assign(new Error("db"), { code }) })), code);
  assert.ok(isTimeout(new TimedOut()));
  for (const e of [new Error("x"), Object.assign(new Error("x"), { code: "40P01" }), "x", null]) assert.ok(!isTimeout(e));

  const quiet = console.error;
  const said: unknown[][] = [];
  console.error = (...a: unknown[]) => said.push(a);
  await afterwards("a write", async () => Promise.reject(new Error("a detail")));
  console.error = quiet;
  assert.deepEqual(said, [["[call-check] a write:", "Error"]], "never throws, never says the detail");
}

function counts() {
  const window = (list: unknown) => ({ timezone: "UTC", [SLOW_CHECKS]: list });
  const turn = (list: unknown, timedOut: string[], passed: string[]) => afterTurn(window(list), { timedOut, passed });
  assert.deepEqual(turn(undefined, ["a"], []), { list: [["a", 0, true]], setAside: [] }, "nobody else passed: open");
  assert.deepEqual(turn(undefined, ["a"], ["b"]).list, [["a", 1, false]], "another passed in the turn");
  assert.deepEqual(turn([["a", 0, true]], [], ["b"]).list, [["a", 1, false]], "another passed since");
  assert.deepEqual(turn([["a", 2, true]], ["a"], ["b"]).list, [["a", 4, false]], "the open one and this one");
  assert.deepEqual(turn([["a", 4, false]], [], ["b"]).list, [["a", 4, false]], "nothing open: another's check counts nothing");
  assert.deepEqual(turn([["a", 4, true], ["b", 1, false]], [], ["a"]).list, [["b", 1, false]], "its own check passed: cleared, and no other's open");
  assert.deepEqual(turn([["b", 1, true], ["a", 0, true]], [], ["a"]).list, [["b", 2, false]]);

  // Everyone times out, for as long as it lasts: nobody is set aside, and one timeout each is all it leaves.
  let list: unknown = [];
  for (let i = 0; i < 50; i++) {
    const after = turn(list, ["a", "b"], []);
    assert.deepEqual(after.setAside, []);
    list = after.list;
  }
  assert.deepEqual(turn(list, [], ["c"]), { list: [["a", 1, false], ["b", 1, false]], setAside: [] });

  list = [];
  for (let i = 1; i <= SLOW_CHECKS_LIMIT; i++) {
    const after = turn(list, ["a"], ["b"]);
    assert.deepEqual(after.setAside, i === SLOW_CHECKS_LIMIT ? ["a"] : [], `${i}`);
    list = after.list;
  }
  assert.equal(SLOW_CHECKS_LIMIT, 5);
  // Could not be ended then: it stays at the limit, to be ended the next time.
  assert.deepEqual(turn(list, ["a"], ["b"]), { list: [["a", 5, false]], setAside: ["a"] });

  // Bounded: the latest fifty.
  const many = Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
  const kept = turn(undefined, many, ["b"]).list;
  assert.deepEqual(kept.map(([id]) => id), many.slice(10));
  assert.ok(JSON.stringify(kept).length < 3_000);

  // Anything else stored there is no count.
  for (const odd of [undefined, null, "x", {}, [1, null, ["a"], [1, 1, true], ["a", 1.5, true]]]) assert.ok(!hasSlowChecks(window(odd)));
  for (const odd of [null, undefined, "x", 3]) assert.ok(!hasSlowChecks(odd));
  assert.ok(hasSlowChecks(window([["a", 0, true]])));
}

limits()
  .then(counts)
  .then(() => console.log("ALL SLOW CHECKS TESTS PASSED"))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
