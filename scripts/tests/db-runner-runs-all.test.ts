// `npm run test:db` (scripts/run-db-suites.sh) runs EVERY suite even after one
// fails, reports each failure, and exits non-zero if any failed. A runner that
// stops at the first red suite leaves every suite behind it unchecked (#512 →
// #515: site3-auth-db went red and the suites after it went dark).
// Behavioural: the real runner, copied into a throwaway tree with fake suites.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const ENV: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NODE_ENV: "test" };
const tmp = mkdtempSync(path.join(os.tmpdir(), "db-runner-runs-all-"));
try {
  const scripts = path.join(tmp, "scripts");
  mkdirSync(scripts);
  copyFileSync(path.join(ROOT, "scripts/run-db-suites.sh"), path.join(scripts, "run-db-suites.sh"));
  const ran = path.join(tmp, "ran.log");
  const suite = (name: string, code: number) => {
    const f = path.join(scripts, `${name}-db.sh`);
    writeFileSync(f, `#!/usr/bin/env bash\necho ${name} >> "${ran}"\nexit ${code}\n`);
    chmodSync(f, 0o755);
  };
  // Alphabetical order = run order: a failure first, one in the middle.
  suite("a-first", 1);
  suite("b-second", 0);
  suite("c-third", 1);
  suite("d-fourth", 0);

  const r = spawnSync("bash", [path.join(scripts, "run-db-suites.sh")], { encoding: "utf8", env: ENV });
  assert.notEqual(r.status, 0, "any failed suite → a non-zero exit");
  assert.deepEqual(readFileSync(ran, "utf8").trim().split("\n"), ["a-first", "b-second", "c-third", "d-fourth"], "every suite runs, even after a failure");
  assert.match(r.stdout, /FAILED {3}a-first \(\d+s\)/, "the first failure is reported");
  assert.match(r.stdout, /FAILED {3}c-third \(\d+s\)/, "a later failure is reported too");
  assert.match(r.stdout, /passed {3}b-second/);
  assert.match(r.stdout, /passed {3}d-fourth/);
  assert.doesNotMatch(r.stdout, /skipped/, "nothing is skipped after a failure");
  assert.match(r.stdout, /DB suites: 2 failed, total \d+s/, "the failure count and the total time");

  // All green → exit 0.
  rmSync(ran);
  suite("a-first", 0);
  suite("c-third", 0);
  const g = spawnSync("bash", [path.join(scripts, "run-db-suites.sh")], { encoding: "utf8", env: ENV });
  assert.equal(g.status, 0, "all suites green → exit 0");
  assert.match(g.stdout, /DB suites: 0 failed/);

  // --only still runs just that one (and reports the others as skipped).
  rmSync(ran);
  const o = spawnSync("bash", [path.join(scripts, "run-db-suites.sh"), "--only", "b-second"], { encoding: "utf8", env: ENV });
  assert.equal(o.status, 0);
  assert.deepEqual(readFileSync(ran, "utf8").trim().split("\n"), ["b-second"], "--only runs one suite");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log("db-runner-runs-all: ok");
