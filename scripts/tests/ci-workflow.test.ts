// The CI workflow's own rules (.github/workflows/ci.yml), read as text, job by job:
//   1. no job downloads a container image (a registry refusal failed the
//      bundle job before its first step, twice);
//   2. a job that uses a server on 127.0.0.1 starts it first, itself;
//   3. every job ends with the public-log scan, skipped ONLY when the checkout
//      did not succeed (no script, so no log, exists then).
// Run with:  npx tsx scripts/tests/ci-workflow.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const SRC = readFileSync(path.join(__dirname, "..", "..", ".github", "workflows", "ci.yml"), "utf8");

const LAST = `      - name: Log scan (public logs)
        if: always() && steps.checkout.outcome == 'success'
        run: node scripts/ci/log-scan.mjs --scan "$CI_LOG_DIR"`;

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
    if (!/    steps:\n      - uses: actions\/checkout@\S+.*\n        id: checkout\n/.test(job)) out.push(`${name}: first step is not the checkout`);
    if (!job.endsWith(LAST)) out.push(`${name}: last step is not the log scan`);
  }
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
seen("always() && steps.checkout.outcome == 'success'", "success()", "guards: last step is not the log scan");

console.log("ALL CI WORKFLOW TESTS PASSED");
