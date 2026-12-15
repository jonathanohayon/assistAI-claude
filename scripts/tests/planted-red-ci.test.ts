// DO NOT MERGE: CI planted-red proof (branch ci/planted-red, PR closed unmerged).
// 1. prints a SYNTHETIC key-shaped string, built at run time (never valid, no
//    such literal in the repo): the CI log scan of this job must FAIL;
// 2. one obviously fake failing assertion on mock data: the unit job must be RED.
import assert from "node:assert/strict";

const synthetic = ["s", "k", "-"].join("") + "plantedNeverValid".repeat(2) + "0000";
console.log(`planted-red: synthetic key-shaped value for the log scan: ${synthetic}`);

const mockTenant = { email: "tenant@example.test", minutes: 2 };
assert.equal(mockTenant.minutes, 3, "planted red: 2 is not 3 (intended failure)");
