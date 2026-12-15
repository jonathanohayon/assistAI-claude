#!/usr/bin/env node
// The named browser passes a change requires before merge
// (scripts/lib/browser-passes.mjs; README: scripts/tests/browser/README.md).
//
//   node scripts/browser-passes.mjs <base-sha>
//       the changed files = `git diff --name-only <base-sha>` (the base
//       against the checkout: <base-sha>...HEAD plus any uncommitted change,
//       a superset); the base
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

/** The base argument, refused unless a full 40-char hex SHA (never a moving ref). */
function baseSha(arg) {
  if (!/^[0-9a-f]{40}$/.test(arg)) fail(`the base must be a full 40-hex commit SHA (no moving ref), got: ${arg}`);
  return arg;
}

const args = process.argv.slice(2);
let files;
if (args[0] === "--files") {
  files = args.slice(1);
} else {
  if (args.length !== 1) fail("one argument: the base commit's full SHA");
  const base = baseSha(args[0]);
  // <base> against the checkout: the commits of <base>...HEAD when <base> is
  // the branch's base (an ancestor), plus any uncommitted change; with a newer
  // main, main's own changes too. Always a SUPERSET (more passes, never fewer).
  const r = spawnSync("git", ["diff", "--name-only", `${base}`], { cwd: ROOT, encoding: "utf8" });
  if (r.status !== 0) fail(`the diff from ${base} failed (exit ${r.status}): ${(r.stderr || "").trim()}`);
  files = r.stdout.split("\n").filter(Boolean);
  console.error(`browser passes: ${files.length} changed file(s) between ${base} and the checkout`);
}

for (const f of files) {
  const c = classifyPath(f);
  console.error(`  ${f}: ${c.bucket} → ${c.passes.length ? c.passes.join(", ") : "none"} (${c.reason})`);
}
const need = requiredPasses(files);
process.stdout.write(need.length ? need.map((n) => `pass ${n}\n`).join("") : "none\n");
