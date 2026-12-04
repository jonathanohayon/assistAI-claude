// The minutes admin alert's test seam (lib/minutes-admin-alerts-deps.ts
// setMinutesAlertDepsForTests) can never be flipped in production:
//   1. behaviour: under NODE_ENV=production it THROWS and the cron keeps the
//      real deps; outside production it overrides, and null resets to the
//      real deps;
//   2. source guard: outside its own module, only scripts/tests/ calls it, and
//      the guard does find the DB suite's call (it is not scanning nothing).
// No database is touched (lib/db is lazy). Mock data only.
// Run with:  npx tsx scripts/tests/minutes-admin-alert-seam.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(__dirname, "..", "..");
const env = process.env as Record<string, string | undefined>;

async function main() {
  const { minutesAdminAlertDeps, realMinutesAdminAlertDeps, setMinutesAlertDepsForTests } = await import(
    "../../lib/minutes-admin-alerts-deps"
  );

  // ── 1. Behaviour ──────────────────────────────────────────────────────
  assert.equal(minutesAdminAlertDeps(), realMinutesAdminAlertDeps, "default = the real deps");
  assert.ok(Object.isFrozen(realMinutesAdminAlertDeps), "the real deps cannot be mutated");
  const prev = env.NODE_ENV;
  const fake = { now: () => new Date(0) };
  try {
    env.NODE_ENV = "production";
    assert.throws(() => setMinutesAlertDepsForTests(fake), /refused in production/);
    assert.throws(() => setMinutesAlertDepsForTests(null), /refused in production/);
    assert.equal(minutesAdminAlertDeps(), realMinutesAdminAlertDeps, "production: still the real deps");
  } finally {
    if (prev === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = prev;
  }
  setMinutesAlertDepsForTests(fake);
  assert.equal(minutesAdminAlertDeps().now().getTime(), 0, "outside production the override applies");
  assert.equal(minutesAdminAlertDeps().claim, realMinutesAdminAlertDeps.claim, "the rest stays real");
  setMinutesAlertDepsForTests(null);
  assert.equal(minutesAdminAlertDeps(), realMinutesAdminAlertDeps, "null = reset");
  console.log("ok: the seam throws under NODE_ENV=production; overrides elsewhere; null resets");

  // ── 2. Source guard ───────────────────────────────────────────────────
  const SKIP = new Set(["node_modules", ".git", ".next", ".tmp"]);
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (SKIP.has(name)) continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|mjs|cjs)$/.test(name)) files.push(p);
    }
  };
  walk(ROOT);
  const users = files
    .filter((f) => readFileSync(f, "utf8").includes("setMinutesAlertDepsForTests"))
    .map((f) => relative(ROOT, f).split("\\").join("/"));
  const outside = users.filter((f) => f !== "lib/minutes-admin-alerts-deps.ts" && !f.startsWith("scripts/tests/"));
  assert.deepEqual(outside, [], "only scripts/tests/ uses the seam");
  assert.ok(users.includes("scripts/tests/minutes-admin-alert-db.test.ts"), `the guard finds the DB suite (found: ${users.join(", ")})`);
  assert.ok(users.includes("lib/minutes-admin-alerts-deps.ts"), "the guard finds the definition");
  console.log(`ok: source guard: ${users.length} files name the seam, all in scripts/tests/ or its module (${files.length} scanned)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
