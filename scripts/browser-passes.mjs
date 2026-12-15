#!/usr/bin/env node
// The named browser passes a change requires before merge
// (scripts/lib/browser-passes.mjs; README: scripts/tests/browser/README.md).
//
//   node scripts/browser-passes.mjs <base-sha>
//       the changed files = `git diff --name-only <base-sha>...HEAD`; the base
//       is a FULL 40-hex SHA (never a moving ref such as origin/main).
//   node scripts/browser-passes.mjs --files <path>...
//       the given paths (no git).
//
// STDOUT: one line per required pass, `pass <name>`, or the single line
// `none`; nothing else. Every path's bucket and reason go to STDERR.
// The default run (`npm run test:browser`) is always required and not listed.
// Exit 0 when the list was computed, 2 on a usage / git error (stdout empty).
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { classifyPath, requiredPasses } from "./lib/browser-passes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fail(msg) {
  console.error(msg);
  console.error("usage: node scripts/browser-passes.mjs <base-sha (40 hex)> | --files <path>...");
  process.exit(2);
}

const args = process.argv.slice(2);
let files;
if (args[0] === "--files") {
  files = args.slice(1);
} else {
  if (args.length !== 1) fail("one argument: the base commit's full SHA");
  const base = args[0];
  if (!/^[0-9a-f]{40}$/.test(base)) fail(`the base must be a full 40-hex commit SHA (no moving ref), got: ${base}`);
  const r = spawnSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) fail(`git diff --name-only ${base}...HEAD failed (exit ${r.status}): ${(r.stderr || "").trim()}`);
  files = r.stdout.split("\n").filter(Boolean);
  console.error(`browser passes: ${files.length} changed file(s) in ${base}...HEAD`);
}

for (const f of files) {
  const c = classifyPath(f);
  console.error(`  ${f}: ${c.bucket} → ${c.passes.length ? c.passes.join(", ") : "none"} (${c.reason})`);
}
const need = requiredPasses(files);
process.stdout.write(need.length ? need.map((n) => `pass ${n}\n`).join("") : "none\n");
