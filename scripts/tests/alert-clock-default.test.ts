// alertAdmins' default clock (lib/alerts.ts `alertClock`) is the REAL time, and
// only tests ever change it.
//
// A suite that pins a fixed instant sets `alertClock.now` (and restores it in a
// finally) so every alert it triggers claims the shared ledger on one clock.
// Production must never assign it: a pinned clock in production would freeze
// every alert's dedup window.
//
// Run with: npx tsx scripts/tests/alert-clock-default.test.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");

async function main() {
  // 1. A fresh import: the default clock is the real time.
  const { alertClock } = await import("../../lib/alerts");
  const before = Date.now();
  const t = alertClock.now();
  const after = Date.now();
  assert.ok(t >= before && t <= after, `the default alert clock is Date.now (got ${t}, real ${before}..${after})`);
  console.log("ok: alertClock.now() is the real time on a fresh import");

  // 2. Only test files assign it. Sensor first: the pattern does find the
  // suite that legitimately pins it.
  const grep = (pattern: string, ...paths: string[]) => {
    try {
      return execFileSync("git", ["grep", "-n", "-E", pattern, "--", ...paths], { cwd: ROOT, encoding: "utf8" }).trim();
    } catch {
      return ""; // git grep exits 1 when nothing matches
    }
  };
  const WRITE = String.raw`alertClock\.now[[:space:]]*=[^=]`;
  assert.ok(grep(WRITE, "scripts/tests").includes("trial-once-db.test.ts"), "sensor: the pattern sees the test that pins the clock");
  const outsideTests = grep(WRITE, ".", ":!scripts/tests");
  assert.equal(outsideTests, "", `no production code assigns alertClock.now:\n${outsideTests}`);
  console.log("ok: only test files assign alertClock.now (the sensor sees the one that does)");

  console.log("\nALL ALERT CLOCK DEFAULT TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
