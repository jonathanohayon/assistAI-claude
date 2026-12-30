// The CI workflow's own rules (.github/workflows/ci.yml), read as text, job by job:
//   1. no job downloads a container image (a registry refusal failed the
//      bundle job before its first step, twice);
//   2. a job that uses a server on 127.0.0.1 starts it first, itself;
//   3. every job ends with the public-log scan, skipped ONLY when neither
//      download of the code succeeded (no script, so no log, exists then);
//   4. the download of the code has 3 minutes, then ONE more try with the same
//      settings; it is the only step that may fail without a red, and the only
//      one tried again.
//   5. the database suites run on one PostgreSQL major (18), named once:
//      that version's own folder, an error when it is missing, never another one.
//   6. the two unit cases that need a real server run in that job, once.
// Run with:  npx tsx scripts/tests/ci-workflow.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const SRC = readFileSync(path.join(__dirname, "..", "..", ".github", "workflows", "ci.yml"), "utf8");

const LAST = `      - name: Log scan (public logs)
        if: always() && (steps.checkout.outcome == 'success' || steps.checkout-again.outcome == 'success')
        run: node scripts/ci/log-scan.mjs --scan "$CI_LOG_DIR"`;

/** The two download steps, together, at the start of a job: the same version, the same settings. */
const DOWNLOAD = new RegExp(
  "    steps:\\n" +
    "      - uses: (actions/checkout@[0-9a-f]{40}) .*\\n        id: checkout\\n        timeout-minutes: 3\\n        continue-on-error: true\\n        with:\\n((?:          .*\\n)+)" +
    "      - uses: \\1 .*\\n        id: checkout-again\\n        if: steps\\.checkout\\.outcome == 'failure'\\n        timeout-minutes: 3\\n        with:\\n\\2(?=      - )",
);

/** job name -> its block, comment lines out. */
function jobsOf(src: string): Array<[string, string]> {
  const body = src.slice(src.indexOf("\njobs:\n") + "\njobs:\n".length).replace(/^\s*#.*\n/gm, "");
  return body.split(/^(?=  [\w-]+:$)/m).filter((b) => b.trim()).map((b) => [b.trim().split(":")[0], b.trimEnd()]);
}

function problems(src: string): string[] {
  const out: string[] = [];
  for (const [name, job] of jobsOf(src)) {
    if (/^\s*(?:services|container|image):|docker:\/\//m.test(job)) out.push(`${name}: container image`);
    const pg = job.indexOf("bash scripts/ci/start-postgres.sh");
    for (const script of ["bash scripts/ci/bundle-check.sh", "bash scripts/ci/payloads.sh"]) {
      const at = job.indexOf(script);
      if (at >= 0 && !(pg >= 0 && pg < at)) out.push(`${name}: no Postgres before ${script}`);
    }
    if (!DOWNLOAD.test(job)) out.push(`${name}: the job does not start with the download and its one retry`);
    const after = job.replace(DOWNLOAD, "");
    if (/continue-on-error|actions\/checkout@|outcome == 'failure'|failure\(\)|\bretry\b|--retries/.test(after)) out.push(`${name}: a step other than the download may fail or be tried again`);
    if (!job.endsWith(LAST)) out.push(`${name}: last step is not the log scan`);
  }
  const db = jobsOf(src).find(([name]) => name === "db")?.[1] ?? "";
  const suites = db.indexOf("bash scripts/ci/db-shard.sh");
  const major = db.indexOf('      PG_EXPECT_MAJOR: "18"\n');
  const bin = db.indexOf('bin="/usr/lib/postgresql/$PG_EXPECT_MAJOR/bin"\n');
  const missing = db.indexOf('[ -x "$bin/$b" ] || { echo "FAIL: PostgreSQL $PG_EXPECT_MAJOR is not on this runner');
  const onPath = db.indexOf('echo "$bin" >> "$GITHUB_PATH"');
  if (!(major >= 0 && major < bin && bin < missing && missing < onPath && onPath < suites)) out.push("db: the suites do not run on PostgreSQL 18 only");
  if (/exit 0|postgresql\/\*|\|\| true/.test(db) || db.split("PG_EXPECT_MAJOR:").length !== 2) out.push("db: another PostgreSQL version may be used");
  if (!db.includes("        if: matrix.shard == 2\n        run: bash scripts/ci/run-logged.sh server-cases env -u DATABASE_URL bash scripts/ci/server-cases.sh\n")) out.push("db: the two real-server cases are not run");
  return out;
}

assert.ok(jobsOf(SRC).length >= 8, "the jobs are read");
assert.deepEqual(problems(SRC), []);

// Presence controls: each rule sees its own breach.
const seen = (from: string, to: string, want: string) => {
  assert.ok(SRC.includes(from), `control: ${from}`);
  assert.ok(problems(SRC.replace(from, to)).some((p) => p.includes(want)), `seen: ${want}`);
};
seen("  bundle:\n", "  bundle:\n    services:\n      postgres:\n        image: x\n", "bundle: container image");
seen("scripts/ci/start-postgres.sh\n      - name: Build", "true\n      - name: Build", "bundle: no Postgres before");
seen("always() && (steps.checkout.outcome == 'success' || steps.checkout-again.outcome == 'success')", "success()", "guards: last step is not the log scan");

seen("        timeout-minutes: 3\n        continue-on-error", "        continue-on-error", "guards: the job does not start with the download");
seen("        if: steps.checkout.outcome == 'failure'\n", "", "guards: the job does not start with the download");
seen("        id: checkout-again\n", "        id: checkout-again\n        continue-on-error: true\n", "guards: the job does not start with the download");
seen("      - name: tsc --noEmit\n", "      - name: tsc --noEmit\n        continue-on-error: true\n", "tsc: a step other than the download");
seen("      - name: npm test\n", "      - name: npm test\n        run: npm test\n      - name: again\n        if: failure()\n", "unit: a step other than the download");

seen('      PG_EXPECT_MAJOR: "18"\n', "", "db: the suites do not run on PostgreSQL 18 only");
seen('      PG_EXPECT_MAJOR: "18"\n', '      PG_EXPECT_MAJOR: "16"\n', "db: the suites do not run on PostgreSQL 18 only");
seen('            [ -x "$bin/$b" ] || {', '            [ -x "$bin/$b" ] && {', "db: the suites do not run on PostgreSQL 18 only");
seen('bin="/usr/lib/postgresql/$PG_EXPECT_MAJOR/bin"\n', 'bin="$(ls -d /usr/lib/postgresql/*/bin | tail -1)"\n', "db: another PostgreSQL version may be used");

seen(" bash scripts/ci/server-cases.sh", " true", "db: the two real-server cases are not run");

console.log("ALL CI WORKFLOW TESTS PASSED");
