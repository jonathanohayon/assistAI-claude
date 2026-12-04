// Guard: every scripts/tests/*-db.test.ts is run by some scripts/*-db.sh, so
// `npm run test:db` (which runs only the *-db.sh scripts) never leaves a DB
// test dark. A *-db.test.ts skips itself without its env var, so under
// `npm test` an orphan passes silently forever: this file is what catches it.
// "Run by" = the path scripts/tests/<file> appears on a non-comment line of a
// discovered *-db.sh (a mention in a comment does not run anything).
// Self-check: the same function on a temp tree with a planted orphan, a
// comment-only reference and a wired test (the temp dir is removed after).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverDbSuites } from "../lib/test-discovery.mjs";

const ROOT = path.resolve(__dirname, "..", "..");

/** The scripts/tests/*-db.test.ts files that no scripts/*-db.sh runs, sorted. */
function orphanDbTests(root: string): string[] {
  const tests = readdirSync(path.join(root, "scripts", "tests"))
    .filter((n) => n.endsWith("-db.test.ts"))
    .sort();
  const code = discoverDbSuites(root)
    .map(({ file }) =>
      readFileSync(path.join(root, file), "utf8")
        .split("\n")
        .filter((l) => !l.trimStart().startsWith("#"))
        .join("\n"),
    )
    .join("\n");
  return tests.filter((t) => !code.includes(`scripts/tests/${t}`));
}

// ── Self-check on a temp tree ──────────────────────────────────────────
const tmp = mkdtempSync(path.join(os.tmpdir(), "db-orphans-guard-"));
try {
  mkdirSync(path.join(tmp, "scripts", "tests"), { recursive: true });
  for (const t of ["wired-db.test.ts", "orphan-db.test.ts", "comment-only-db.test.ts", "plain.test.ts"]) {
    writeFileSync(path.join(tmp, "scripts", "tests", t), "");
  }
  writeFileSync(path.join(tmp, "scripts", "wired-db.sh"), "#!/usr/bin/env bash\nnpx tsx scripts/tests/wired-db.test.ts\n");
  writeFileSync(path.join(tmp, "scripts", "comment-only-db.sh"), "#!/usr/bin/env bash\n# runs scripts/tests/comment-only-db.test.ts\ntrue\n");
  assert.deepEqual(orphanDbTests(tmp), ["comment-only-db.test.ts", "orphan-db.test.ts"], "the guard sees a planted orphan and a comment-only reference");
  writeFileSync(path.join(tmp, "scripts", "orphan-db.sh"), "npx tsx scripts/tests/orphan-db.test.ts\n");
  writeFileSync(path.join(tmp, "scripts", "comment-only-db.sh"), "npx tsx scripts/tests/comment-only-db.test.ts\n");
  assert.deepEqual(orphanDbTests(tmp), [], "wiring them clears the guard");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log("ok: the guard flags a planted orphan *-db.test.ts and a comment-only reference");

// ── The real tree ──────────────────────────────────────────────────────
const orphans = orphanDbTests(ROOT);
assert.deepEqual(
  orphans,
  [],
  `these DB tests never run under npm run test:db (no scripts/*-db.sh runs them): ${orphans.join(", ")}; add a scripts/<name>-db.sh on the pattern of the others`,
);
const n = readdirSync(path.join(ROOT, "scripts", "tests")).filter((x) => x.endsWith("-db.test.ts")).length;
console.log(`ok: all ${n} scripts/tests/*-db.test.ts are run by a scripts/*-db.sh`);
