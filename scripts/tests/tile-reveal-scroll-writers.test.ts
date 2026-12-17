// WHO MAY SCROLL THE PAGE on the configuration form (app/[locale]/dashboard/config-form.tsx), and the
// link-open hold's BOUNDS (#693, VP 17/12, reversing the 09/12 removal of the hold).
//
// The 09/12 fix made the tile reveal ONE writer; #693 adds ONE more, named and bounded: the ?tile= link
// open's hold (config/tile-reveal.ts holdStep), which re-aims the heading while a cold page settles, for at
// most TILE_REVEAL_HOLD_MAX_MS and only until it held still TILE_REVEAL_HOLD_STILL_MS. This guard:
//   1. lists every page-scroll write in config-form.tsx by the blocks that enclose it and compares the list
//      with the approved inventory: a SECOND writer anywhere (in the hold or elsewhere) → RED;
//   2. pins the hold's one write: behind `next.kind === "correct"` (holdStep's verdict), instant (reduced
//      motion: nothing animates), and no timer of its own;
//   3. reads the hold's bounds from tile-reveal.ts (named constants, never literals here) and compares them
//      with the approved ceilings (400 ms still, 2.5 s max): a bound RAISED → RED; holdStep's own body uses
//      the constants, no numeric literal;
//   4. the suite's diagnostics (91-tile-open, "the hold corrected: <element> Δ") stay test-side: the
//      product sources carry none of it.
// Each rule is proven on planted sources / fixtures first (presence: red), then run on the real files.
// Run with:  npx tsx scripts/tests/tile-reveal-scroll-writers.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { TILE_REVEAL_HOLD_MAX_MS, TILE_REVEAL_HOLD_STILL_MS } from "../../app/[locale]/dashboard/config/tile-reveal";
import { REPO_ROOT } from "./helpers/source-scan";

/** The VP's approved ceilings for the hold (17/12). Raising a product bound past these is RED. */
export const APPROVED_HOLD_STILL_MS = 400;
export const APPROVED_HOLD_MAX_MS = 2500;

/** Comments blanked (same length, newlines kept): their words are never read as calls. */
function blankComments(src: string): string {
  const keep = (m: string) => m.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, keep).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, pre: string) => pre + keep(m.slice(pre.length)));
}

/** The opening-brace positions enclosing `at`, outermost first. */
function enclosingBraces(code: string, at: number): number[] {
  const stack: number[] = [];
  for (let i = 0; i < at; i++) {
    if (code[i] === "{") stack.push(i);
    else if (code[i] === "}") stack.pop();
  }
  return stack;
}

/** The block opened at `open` (its text, braces included). */
function blockAt(code: string, open: number): string {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return code.slice(open, i + 1);
  }
  return code.slice(open);
}

/** A block's name: `const NAME = (…) => {` → NAME; `useEffect(() => {` / `useLayoutEffect(() => {` → the hook. */
function blockName(code: string, open: number): string | null {
  const before = code.slice(Math.max(0, open - 160), open);
  const named = before.match(/\bconst\s+(\w+)\s*=\s*(?:\([^()]*\)|\w+)\s*=>\s*$/);
  if (named) return named[1];
  const hook = before.match(/\b(useEffect|useLayoutEffect)\(\s*\(\)\s*=>\s*$/);
  return hook ? hook[1] : null;
}

export type ScrollWrite = { kind: "scrollTo" | "scrollIntoView" | "scrollTop="; at: number; line: number; path: string };

/** Every page-scroll write in `src` (window.scrollTo / scrollBy / scroll, scrollIntoView, scrollTop / scrollLeft =), with its block path. */
export function scrollWrites(src: string): ScrollWrite[] {
  const code = blankComments(src);
  const patterns: Array<[ScrollWrite["kind"], RegExp]> = [
    ["scrollTo", /\b(?:scrollTo|scrollBy)\s*\(|\bwindow\.scroll\s*\(/g],
    ["scrollIntoView", /\bscrollIntoView(?:IfNeeded)?\s*\(/g],
    ["scrollTop=", /\.scroll(?:Top|Left)\s*=(?!=)/g],
  ];
  const out: ScrollWrite[] = [];
  for (const [kind, re] of patterns) {
    for (const m of code.matchAll(re)) {
      const at = m.index ?? 0;
      const path = enclosingBraces(code, at).map((b) => blockName(code, b)).filter((n): n is string => n !== null).join(">") || "(top level)";
      out.push({ kind, at, line: code.slice(0, at).split("\n").length, path });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The approved inventory of config-form.tsx's page-scroll writes ("<block path>:<kind>", sorted). */
export const APPROVED_WRITERS = [
  // A refused save brings its first invalid field into view (the next frame after the render that marks it).
  "useEffect>attempt:scrollIntoView",
  // The reveal: reduced motion, a click's open (the one write) and a link's open (its landing).
  "useLayoutEffect:scrollTo",
  "useLayoutEffect:scrollTo",
  // The reveal's bounded smooth scroll (normal motion), one write per frame.
  "useLayoutEffect>animate:scrollTo",
  // #693: THE link open's hold, one write (a correction).
  "useLayoutEffect>hold>step:scrollTo",
  // ?tile=campaigns (locked): the grid brought into view under the upsell.
  "useEffect:scrollIntoView",
].sort();

/** Problems with config-form's writers: not the approved inventory, or the hold's write not pinned. */
export function writerProblems(src: string): string[] {
  const code = blankComments(src);
  const writes = scrollWrites(src);
  const found = writes.map((w) => `${w.path}:${w.kind}`).sort();
  const problems: string[] = [];
  const extra = [...found];
  for (const a of APPROVED_WRITERS) {
    const i = extra.indexOf(a);
    if (i >= 0) extra.splice(i, 1);
  }
  const missing = [...APPROVED_WRITERS];
  for (const f of found) {
    const i = missing.indexOf(f);
    if (i >= 0) missing.splice(i, 1);
  }
  for (const e of extra) problems.push(`an unapproved page-scroll writer: ${e} (line ${writes.find((w) => `${w.path}:${w.kind}` === e)?.line})`);
  for (const m of missing) problems.push(`an approved writer is gone (update the inventory with the VP): ${m}`);
  const hold = writes.filter((w) => w.path.split(">").includes("hold"));
  if (hold.length !== 1) problems.push(`the hold must make exactly ONE write; it has ${hold.length}`);
  for (const w of hold) {
    const braces = enclosingBraces(code, w.at);
    const holdOpen = braces.find((b) => blockName(code, b) === "hold");
    const holdBody = holdOpen === undefined ? "" : blockAt(code, holdOpen);
    const inner = code.slice(braces[braces.length - 1] - 80, w.at);
    if (!/if\s*\(\s*next\.kind\s*===\s*"correct"\s*\)\s*\{\s*(?:window\.)?$/.test(inner)) problems.push(`the hold's write is not behind \`next.kind === "correct"\` (line ${w.line})`);
    const call = code.slice(w.at, code.indexOf(")", w.at) + 1);
    if (!/behavior:\s*"instant"/.test(call)) problems.push(`the hold's write is not instant (line ${w.line}): ${call}`);
    if (!/\bholdStep\s*\(/.test(holdBody)) problems.push("the hold does not ask holdStep()");
    if (/\b(?:setTimeout|setInterval)\s*\(/.test(holdBody)) problems.push("the hold has a timer of its own (its bounds are holdStep's)");
  }
  return problems;
}

/** Problems with the hold's bounds against the approved ceilings. */
export function boundsProblems(b: { stillMs: number; maxMs: number }): string[] {
  const problems: string[] = [];
  if (!(b.stillMs > 0 && b.stillMs <= APPROVED_HOLD_STILL_MS)) problems.push(`TILE_REVEAL_HOLD_STILL_MS ${b.stillMs} is over the approved ${APPROVED_HOLD_STILL_MS} ms`);
  if (!(b.maxMs > 0 && b.maxMs <= APPROVED_HOLD_MAX_MS)) problems.push(`TILE_REVEAL_HOLD_MAX_MS ${b.maxMs} is over the approved ${APPROVED_HOLD_MAX_MS} ms`);
  return problems;
}

/** holdStep's body uses the named bounds and no numeric literal of its own (0.5 px / 1 px rounding aside). */
export function holdStepProblems(revealSrc: string): string[] {
  const code = blankComments(revealSrc);
  const at = code.search(/export function holdStep\(/);
  if (at < 0) return ["holdStep not found in tile-reveal.ts"];
  const body = blockAt(code, code.indexOf("{", code.indexOf(")", at)));
  const problems: string[] = [];
  if (!/\bTILE_REVEAL_HOLD_MAX_MS\b/.test(body)) problems.push("holdStep does not use TILE_REVEAL_HOLD_MAX_MS");
  if (!/\bTILE_REVEAL_HOLD_STILL_MS\b/.test(body)) problems.push("holdStep does not use TILE_REVEAL_HOLD_STILL_MS");
  const literals = [...body.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g)].map((m) => m[0]).filter((n) => n !== "0.5");
  if (literals.length) problems.push(`holdStep has numeric literals of its own: ${literals.join(", ")}`);
  return problems;
}

/** The suite's diagnostics names: never in the product sources. */
export const DIAGNOSTIC_MARKERS = [/__holdDiag/, /__revealSnap/, /\bconsole\.(?:log|info|debug|warn)\b/, /\bdiagnos/i];
export function diagnosticsProblems(file: string, src: string): string[] {
  const code = blankComments(src);
  return DIAGNOSTIC_MARKERS.filter((re) => re.test(code)).map((re) => `${file} carries diagnostics code (${re})`);
}

// ── 1. Presence: the classifier on planted sources ──
const FORM = join(REPO_ROOT, "app/[locale]/dashboard/config-form.tsx");
const REVEAL = join(REPO_ROOT, "app/[locale]/dashboard/config/tile-reveal.ts");
const form = readFileSync(FORM, "utf8");
const reveal = readFileSync(REVEAL, "utf8");
assert.deepEqual(writerProblems(form), [], "the real config-form must pass before the plants prove anything");

const holdWrite = /(if \(next\.kind === "correct"\) \{\n\s*window\.scrollTo\(\{ top: next\.scrollTo, behavior: "instant" \}\);)/;
assert.match(form, holdWrite, "the plant's anchor (the hold's correction) is in the source");
// (a) A second writer in the hold.
const second = form.replace(holdWrite, `$1\n          window.scrollBy({ top: 1, behavior: "instant" });`);
assert.ok(writerProblems(second).some((p) => /exactly ONE write; it has 2/.test(p)), `presence: a second write in the hold → RED: ${writerProblems(second).join("; ")}`);
// (b) A second writer elsewhere (a new effect).
const elsewhere = form.replace("  useEffect(() => () => revealAnim.current?.(), []);", "  useEffect(() => () => revealAnim.current?.(), []);\n  useEffect(() => { window.scrollTo({ top: 0 }); }, []);");
assert.notEqual(elsewhere, form, "the plant (b) found its anchor");
assert.ok(writerProblems(elsewhere).some((p) => /unapproved page-scroll writer: useEffect:scrollTo/.test(p)), `presence: a new writer in another effect → RED: ${writerProblems(elsewhere).join("; ")}`);
// (c) The hold's write made smooth, or no longer behind holdStep's verdict.
const smooth = form.replace(holdWrite, (m) => m.replace('behavior: "instant"', 'behavior: "smooth"'));
assert.ok(writerProblems(smooth).some((p) => /not instant/.test(p)), "presence: a smooth hold write → RED");
const unguarded = form.replace(holdWrite, (m) => m.replace('if (next.kind === "correct") {', 'if (true) {'));
assert.ok(writerProblems(unguarded).some((p) => /not behind/.test(p)), "presence: a hold write not behind holdStep's verdict → RED");
// (d) A timer of its own in the hold.
const timer = form.replace("      const step = () => {", "      setTimeout(() => stop(), 9000);\n      const step = () => {");
assert.notEqual(timer, form, "the plant (d) found its anchor");
assert.ok(writerProblems(timer).some((p) => /timer of its own/.test(p)), "presence: a timer in the hold → RED");
// (e) Bounds raised (fixtures), and a literal in holdStep.
assert.deepEqual(boundsProblems({ stillMs: APPROVED_HOLD_STILL_MS, maxMs: APPROVED_HOLD_MAX_MS }), [], "the approved bounds pass");
assert.equal(boundsProblems({ stillMs: APPROVED_HOLD_STILL_MS + 1, maxMs: APPROVED_HOLD_MAX_MS }).length, 1, "presence: the still bound raised → RED");
assert.equal(boundsProblems({ stillMs: APPROVED_HOLD_STILL_MS, maxMs: APPROVED_HOLD_MAX_MS + 1 }).length, 1, "presence: the max bound raised → RED");
assert.deepEqual(holdStepProblems(reveal), [], "the real holdStep uses the named bounds");
const literal = reveal.replace("m.nowMs - m.startMs >= TILE_REVEAL_HOLD_MAX_MS", "m.nowMs - m.startMs >= 5000");
assert.notEqual(literal, reveal, "the plant (e) found its anchor");
assert.ok(holdStepProblems(literal).length >= 2, `presence: holdStep with a literal bound → RED: ${holdStepProblems(literal).join("; ")}`);
// (f) Diagnostics planted in the product → RED.
assert.equal(diagnosticsProblems("config-form.tsx", `${form}\nglobalThis.__holdDiag = 1;`).length, 1, "presence: a diagnostics global in the product → RED");
assert.equal(diagnosticsProblems("tile-reveal.ts", `${reveal}\nconsole.log("hold");`).length, 1, "presence: a console line in the product → RED");
console.log("ok: presence: a second hold write, a new writer elsewhere, a smooth / unguarded hold write, a hold timer, a raised bound, a literal bound, product diagnostics → each RED");

// ── 2. The real sources ──
assert.deepEqual(writerProblems(form), [], "config-form.tsx: the page-scroll writers are the approved inventory");
assert.deepEqual(boundsProblems({ stillMs: TILE_REVEAL_HOLD_STILL_MS, maxMs: TILE_REVEAL_HOLD_MAX_MS }), [], "the hold's bounds are within the approved ceilings");
assert.deepEqual([...diagnosticsProblems("config-form.tsx", form), ...diagnosticsProblems("tile-reveal.ts", reveal)], [], "no diagnostics code in the product");
console.log(
  `ok: config-form.tsx writes the page's scroll at ${scrollWrites(form).length} approved sites; the link-open hold is ONE instant write behind holdStep, bounded ${TILE_REVEAL_HOLD_STILL_MS} ms still / ${TILE_REVEAL_HOLD_MAX_MS} ms max (approved ${APPROVED_HOLD_STILL_MS} / ${APPROVED_HOLD_MAX_MS}); no diagnostics code in config-form / tile-reveal`,
);
console.log("ALL TILE-REVEAL SCROLL-WRITER TESTS PASSED");
