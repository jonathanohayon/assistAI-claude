// The browser suites' failure list (scripts/tests/browser/failure-list.ts):
// recorded failures are all listed in ONE final failure; none → it passes.
// Run with:  npx tsx scripts/tests/browser-failure-list.test.ts
import assert from "node:assert/strict";

import { FailureList } from "./browser/failure-list";

const quiet = console.error;
console.error = () => {};
try {
  // Two planted failures → both listed, one final failure.
  const list = new FailureList();
  list.record("fr 390 · persona open 2/5 · previous voice", new Error("the heading's top 300px is more than 24px below"));
  list.record("he 1280 · cold load ?tile=tools 4/5", "the tools heading never settled");
  assert.equal(list.count, 2);
  let thrown = 0;
  let message = "";
  try {
    list.throwIfAny();
  } catch (e) {
    thrown++;
    message = (e as Error).message;
  }
  assert.equal(thrown, 1, "one final failure");
  assert.match(message, /^2 check\(s\) failed:/);
  assert.match(message, /1\. fr 390 · persona open 2\/5 · previous voice: the heading's top 300px/);
  assert.match(message, /2\. he 1280 · cold load \?tile=tools 4\/5: the tools heading never settled/);

  // None recorded → passes.
  assert.doesNotThrow(() => new FailureList().throwIfAny());
} finally {
  console.error = quiet;
}
console.log("ok: two planted failures → both listed in ONE final failure; none → the list passes");
console.log("ALL BROWSER-FAILURE-LIST TESTS PASSED");
