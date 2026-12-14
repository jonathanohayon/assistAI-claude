#!/usr/bin/env node
// #666 MAIN-vs-BRANCH DIFFERENTIAL (VP's rule): for the same seeded row and the same request, the
// row STORED by this branch's save code is BYTE-IDENTICAL to the row stored by MAIN's, on every save
// path (reception config, outbound agent, vox connector), every engine, incl. the voice_config NULL
// seed. #666 renames what the browser sees; it changes nothing in what gets stored.
//
//   node scripts/voice-save-differential.mjs [--ref origin/main]
//
// Builds a throwaway DETACHED checkout of <ref> under the scratch dir (VOICE_DIFF_DIR, default
// $TMPDIR/voice-save-differential-<pid>), links this tree's node_modules into it (no install),
// copies the side runner (scripts/tests/fixtures/voice-save-differential/runner.ts) into both
// trees' temp folders, runs each with cwd = its tree (so each loads ITS OWN modules), compares the
// full JSON tuples case by case, prints main vs branch for any divergence, and removes the checkout.
// Presence control: the branch side is re-compared with ONE planted extra field (a fill) → must
// be RED, before the real verdict is trusted. Pure: no database, no network, mock values only.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const ref = process.argv.includes("--ref") ? process.argv[process.argv.indexOf("--ref") + 1] : "origin/main";
const dir = process.env.VOICE_DIFF_DIR ?? path.join(tmpdir(), `voice-save-differential-${process.pid}`);
const runner = path.join(ROOT, "scripts/tests/fixtures/voice-save-differential/runner.ts");

/** The case-by-case divergences of two runs (empty = byte-identical everywhere). */
export function divergences(main, branch) {
  const out = [];
  for (const k of new Set([...Object.keys(main), ...Object.keys(branch)])) {
    const a = JSON.stringify(main[k]);
    const b = JSON.stringify(branch[k]);
    if (a !== b) out.push({ case: k, main: a, branch: b });
  }
  return out;
}

function side(tree, name) {
  const tmp = path.join(tree, ".voice-diff");
  mkdirSync(tmp, { recursive: true });
  const file = path.join(tmp, "runner.ts");
  copyFileSync(runner, file);
  const r = spawnSync(path.join(ROOT, "node_modules/.bin/tsx"), [file], { cwd: tree, env: { ...process.env, SIDE: name }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  rmSync(tmp, { recursive: true, force: true });
  if (r.status !== 0) throw new Error(`${name} side failed: ${(r.stderr || "").split("\n").slice(0, 5).join(" ")}`);
  return JSON.parse(r.stdout);
}

function main() {
  execFileSync("git", ["worktree", "add", "--detach", dir, ref], { cwd: ROOT, stdio: "ignore" });
  try {
    if (!existsSync(path.join(dir, "node_modules"))) symlinkSync(path.join(ROOT, "node_modules"), path.join(dir, "node_modules"));
    const m = side(dir, "main");
    const b = side(ROOT, "branch");
    const cases = Object.keys(m).length;
    // Presence control: the branch side with one extra field filled → RED.
    const first = Object.keys(b)[0];
    const planted = { ...b, [first]: { ...b[first], plantedExtraField: "filled" } };
    if (divergences(m, planted).length !== 1) {
      console.log("FAIL: the differential's own sensor missed a planted extra field");
      return 1;
    }
    console.log(`presence: a planted extra field on « ${first} » → RED (seen)`);
    const nullSeed = Object.keys(m).find((k) => k.startsWith("reception openai | voice_config NULL | another field only"));
    if (nullSeed) {
      const pick = (r) => JSON.stringify([r[nullSeed].voice, r[nullSeed].voiceConfig ? { voiceId: r[nullSeed].voiceConfig.voiceId } : null]);
      console.log(`NULL seed, another field only: main ${pick(m)} | branch ${pick(b)}`);
    }
    const d = divergences(m, b);
    for (const x of d) console.log(`✗ ${x.case}\n    main  : ${x.main}\n    branch: ${x.branch}`);
    console.log(d.length ? `FAIL: ${d.length} of ${cases} cases differ from ${ref}` : `PASS: ${cases} cases byte-identical to ${ref} (reception × 3 engines × 2 seeds × 4 requests, outbound × 2 seeds × 3, vox × 3 engines × 2 seeds × 2)`);
    return d.length ? 1 : 0;
  } finally {
    rmSync(path.join(dir, "node_modules"), { force: true });
    execFileSync("git", ["worktree", "remove", "--force", dir], { cwd: ROOT, stdio: "ignore" });
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exit(main());
