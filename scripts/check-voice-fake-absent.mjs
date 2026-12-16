#!/usr/bin/env node
// Proof that a BUILD carries no trace of the TEST-ONLY fake mic transport
// (components/voice-module-adapters/test-fake-transport.ts, reached only through test-fake-gate.ts, whose
// constant is false in the tree). Scans EVERY file of the build's static/ and server/ (on-demand chunks
// included: a dynamic import is a file there even when no page loads it) for FAKE_WORDS: the fake's
// unique marker and its module name (in a source map, the marker only: see scanBuild).
//
//   node scripts/check-voice-fake-absent.mjs <.next dir>                    a real build: 0 hits → PASS
//   node scripts/check-voice-fake-absent.mjs <.next dir> --expect-present   the harness's fake build: the marker → PASS
//   node scripts/check-voice-fake-absent.mjs --canary-only
//
// Presence control first (VP rule: an absence check proves its sensor sees a presence): three throwaway
// builds go through the SAME scan: a chunk carrying the marker and a chunk carrying a planted import of the
// fake must both be reported; a clean chunk must not. A blind sensor → FAIL without scanning. A scan of
// nothing (no static/ or server/ file) is a FAIL, never a pass.
// Also run by scripts/run-browser-suites.mjs on every standalone build (absent) and on the --voice-fake
// copy's build (present). Pinned by scripts/tests/voice-fake-gate.test.ts.
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The fake's marker (test-fake-transport.ts FAKE_MARKER) and its module's name (an import of it). */
export const FAKE_WORDS = ["VM_FAKE_TEST_TRANSPORT", "test-fake-transport"];
/** The build's folders scanned (every file under them). */
export const SCANNED = ["static", "server"];

function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

/** Every file of <buildDir>/{static,server} holding one of `words`: { files, hits: [{ file, word }] }. */
export function scanBuild(buildDir, words = FAKE_WORDS) {
  let files = 0;
  const hits = [];
  for (const sub of SCANNED) {
    for (const f of walk(path.join(buildDir, sub))) {
      files++;
      // latin1: byte-exact for the ASCII words, whatever the file's encoding (binary files included).
      const text = readFileSync(f).toString("latin1");
      // A server source map (.map) embeds the GATE's source text, which names the fake's module in its dead
      // branch (measured 17/12 on a real build: one .js.map under server/, nothing under static/): in a map
      // only the MARKER counts (a map of the fake module itself carries it in its sourcesContent).
      for (const w of f.endsWith(".map") ? words.slice(0, 1) : words) if (text.includes(w)) hits.push({ file: path.relative(buildDir, f), word: w });
    }
  }
  return { files, hits };
}

/** The canary builds: what each plants, and whether the scan must report it. */
export const CANARY = [
  { name: "marker", chunk: `self.x=function(){return localStorage.getItem("${FAKE_WORDS[0]}")};`, expect: FAKE_WORDS[0] },
  { name: "planted import", chunk: `self.y=()=>import("./test-fake-transport").then(m=>m.go());`, expect: FAKE_WORDS[1] },
  { name: "clean", chunk: `self.z=function(){return "real transport"};`, expect: null },
];

/** The presence control: each canary build through scanBuild. `scan` is a parameter so the unit can blind it. */
export function runCanary({ scan = scanBuild } = {}) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "voice-fake-canary-"));
  try {
    const rows = CANARY.map((c, i) => {
      const dir = path.join(tmp, String(i));
      mkdirSync(path.join(dir, "static", "chunks"), { recursive: true });
      writeFileSync(path.join(dir, "static", "chunks", "canary.js"), c.chunk);
      const r = scan(dir);
      const seen = r.hits.some((h) => h.word === c.expect);
      const ok = c.expect ? seen : r.hits.length === 0 && r.files === 1;
      return { name: c.name, ok, hits: r.hits.length };
    });
    return { seen: rows.every((r) => r.ok), rows };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export const canaryLine = (c) => `canary: ${c.rows.map((r) => `${r.name} ${r.ok ? (r.hits ? "SEEN" : "clean") : "MISSED"}`).join(", ")}`;

/**
 * The verdict for one build. mode "absent": 0 hits over > 0 files. mode "present" (the fake build): the
 * marker itself is found. Returns { pass, line }.
 */
export function verdict(buildDir, mode = "absent", { scan = scanBuild } = {}) {
  const r = scan(buildDir);
  const where = `${r.files} files under ${SCANNED.map((s) => `${path.basename(buildDir)}/${s}`).join(" + ")}`;
  if (r.files === 0) return { pass: false, line: `FAIL: nothing scanned in ${buildDir} (no ${SCANNED.join(" / ")} file): not a build` };
  if (mode === "present") {
    const marker = r.hits.filter((h) => h.word === FAKE_WORDS[0]);
    return marker.length
      ? { pass: true, line: `PASS: the fake build carries the marker ${FAKE_WORDS[0]} (${marker.length} file(s), e.g. ${marker[0].file}; ${where})` }
      : { pass: false, line: `FAIL: the fake build carries NO ${FAKE_WORDS[0]}: it is not the fake app (${where})` };
  }
  return r.hits.length
    ? { pass: false, line: `FAIL: the test-only fake transport is in the build: ${r.hits.slice(0, 5).map((h) => `${h.file} (${h.word})`).join(", ")}${r.hits.length > 5 ? ` … ${r.hits.length} hits` : ""} (${where})` }
    : { pass: true, line: `PASS: no trace of the test-only fake transport (${FAKE_WORDS.join(", ")}) in ${where}` };
}

/** The command; returns the exit code. */
export function main(argv, { canary = runCanary, scan = scanBuild, log = console.log } = {}) {
  const c = canary();
  log(canaryLine(c));
  if (!c.seen) {
    log("FAIL: the canary was not reported as planted by the scan (0 build files scanned)");
    return 1;
  }
  if (argv[0] === "--canary-only") {
    log("PASS: canary seen (canary only)");
    return 0;
  }
  const dir = argv[0];
  if (!dir) {
    log("usage: check-voice-fake-absent.mjs <.next dir> [--expect-present] | --canary-only");
    return 2;
  }
  try {
    if (!statSync(dir).isDirectory()) throw new Error("not a directory");
  } catch (e) {
    log(`FAIL: ${dir}: ${e instanceof Error ? e.message : e}`);
    return 1;
  }
  const v = verdict(path.resolve(dir), argv.includes("--expect-present") ? "present" : "absent", { scan });
  log(v.line);
  return v.pass ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
