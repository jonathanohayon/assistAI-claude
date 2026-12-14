// J2: the motion tokens as SHIPPED. The production build minifies vox.css
// ("560ms" → ".56s", "0.5em" → ".5em"); the engine reads the computed values,
// so a token the engine cannot parse in its shipped form silently turns the
// motion off (it happened: parseMs refused ".56s" in the J2 build slot).
// This test reads the BUILT CSS (.next/static/**/*.css after `next build`)
// and puts every token the engine reads through the engine's OWN parsers:
//   - every --vx-motion-* duration → parseMs (> 0), the easings and the rise
//     non-empty, and no --vx-motion-* the engine does not know;
//   - the other tokens it reads (ENGINE_CSS_TOKENS): --vx-pulse-w → pulseShare,
//     --vx-bar-w + --vx-border-hair-w → wavePitch, --vx-on-signal → a colour;
//   - readMotionTokens over the shipped values gives motion (non-null).
// No build (or a build without the motion layer): a LOUD skip, never silent;
// VOX_BUILT_CSS_REQUIRED=1 (the build gate) turns the skip into a failure.
// VOX_BUILT_DIR=<path to a .next> checks another build (a capture worktree).
// The rule is pure (builtCssOffenders) and shown to fail on mutants first.
// Run with:  npx tsx scripts/tests/vox-built-css.test.ts
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { ENGINE_CSS_TOKENS, LIFT_TOKENS, MOTION_TOKENS, parseMs, pulseShare, readMotionTokens, wavePitch } from "../../components/vox/motion/plan";

const ROOT = path.resolve(__dirname, "..", "..");
const DURATION_KEYS = ["reveal", "stagger", "draw", "step", "rest", "sweep", "turn", "bar", "type", "pop", "convo", "pulse"] as const;
// The motion tokens the engine reads: MOTION_TOKENS, plus the hover-lift set read APART (LIFT_TOKENS).
const KNOWN_MOTION = new Set<string>([...Object.values(MOTION_TOKENS), ...Object.values(LIFT_TOKENS)]);

/** Every `--vx-*: value` declaration in a stylesheet (minified or not), all values per name. */
export function cssTokens(css: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of src.matchAll(/(--vx-[a-z0-9-]+)\s*:\s*((?:[^;{}()]|\([^()]*(?:\([^()]*\)[^()]*)*\))+)/g)) {
    out.set(m[1], [...(out.get(m[1]) ?? []), m[2].trim()]);
  }
  return out;
}

/** What the engine could not read in this (built) stylesheet. Empty = every shipped token parses. */
export function builtCssOffenders(css: string): string[] {
  const tokens = cssTokens(css);
  const out: string[] = [];
  const motionNames = [...tokens.keys()].filter((n) => n.startsWith("--vx-motion-"));
  if (motionNames.length === 0) return ["no --vx-motion-* token in the CSS"];
  for (const n of motionNames) if (!KNOWN_MOTION.has(n)) out.push(`${n}: shipped but not read by the engine (MOTION_TOKENS / LIFT_TOKENS)`);
  // The hover lift's duration parses as shipped (minified) too.
  for (const v of tokens.get(LIFT_TOKENS.hover) ?? []) {
    const ms = parseMs(v);
    if (ms === null || !(ms > 0)) out.push(`${LIFT_TOKENS.hover}: "${v}" refused by parseMs`);
  }
  for (const k of DURATION_KEYS) {
    const name = MOTION_TOKENS[k];
    const values = tokens.get(name);
    if (!values) out.push(`${name}: missing`);
    for (const v of values ?? []) {
      const ms = parseMs(v);
      if (ms === null || !(ms > 0)) out.push(`${name}: "${v}" refused by parseMs`);
    }
  }
  for (const k of ["ease", "easeInOut", "rise", "riseCard"] as const) {
    const values = tokens.get(MOTION_TOKENS[k]);
    if (!values || values.some((v) => !v)) out.push(`${MOTION_TOKENS[k]}: missing or empty`);
  }
  for (const v of tokens.get(ENGINE_CSS_TOKENS.pulseW) ?? ["(missing)"]) if (pulseShare(v) === null) out.push(`${ENGINE_CSS_TOKENS.pulseW}: "${v}" refused by pulseShare`);
  const bars = tokens.get(ENGINE_CSS_TOKENS.barW) ?? [];
  const hairs = tokens.get(ENGINE_CSS_TOKENS.hairW) ?? [];
  if (!bars.length || !hairs.length) out.push(`${ENGINE_CSS_TOKENS.barW} / ${ENGINE_CSS_TOKENS.hairW}: missing`);
  for (const b of bars) for (const h of hairs) if (!(wavePitch(b, h).pitch > 0)) out.push(`wavePitch("${b}", "${h}") gives no bar`);
  const inks = tokens.get(ENGINE_CSS_TOKENS.ink) ?? [];
  if (!inks.length || inks.some((v) => !/^(?:#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)$/i.test(v))) out.push(`${ENGINE_CSS_TOKENS.ink}: not a colour (${inks.join(" | ") || "missing"})`);
  // As the engine reads them: the first (root) value of each.
  if (readMotionTokens((n) => tokens.get(n)?.[0] ?? "") === null) out.push("readMotionTokens over the shipped values: null (no motion)");
  return [...new Set(out)];
}

function cssFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".css"))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

function loudSkip(why: string): never {
  const line = "!".repeat(78);
  console.warn(`${line}\n!! vox-built-css: SKIPPED: ${why}\n!! The shipped motion tokens were NOT checked. Run \`next build\` first, or set\n!! VOX_BUILT_DIR=<path to a .next>. The build gate sets VOX_BUILT_CSS_REQUIRED=1.\n${line}`);
  if (process.env.VOX_BUILT_CSS_REQUIRED === "1") {
    console.error("vox-built-css: FAILED (VOX_BUILT_CSS_REQUIRED=1 and nothing to check)");
    process.exit(1);
  }
  process.exit(0);
}

// ── 1. Mutation proofs (always run, build or not) ───────────────────────────
const SHIPPED_LIKE =
  ":root{--vx-on-signal:#0c0f5c;--vx-border-hair-w:1px;--vx-bar-w:3px;--vx-motion-reveal:.56s;--vx-motion-stagger:90ms;--vx-motion-draw:.7s;--vx-motion-step:.9s;" +
  "--vx-motion-rest:1.4s;--vx-motion-sweep:3.2s;--vx-motion-turn:2.6s;--vx-motion-bar:.52s;--vx-motion-type:70ms;--vx-motion-pop:.16s;--vx-motion-convo:12s;--vx-motion-pulse:2.4s;--vx-motion-rise-card:18px;--vx-motion-ease:cubic-bezier(.2,0,0,1);" +
  "--vx-motion-ease-in-out:cubic-bezier(.5,0,.2,1);--vx-motion-rise:.5em;--vx-pulse-w:40%}:root:dir(rtl){--vx-origin-start:right}";
assert.deepEqual(builtCssOffenders(SHIPPED_LIKE), [], "a minified sheet like the shipped one parses");
assert.deepEqual(cssTokens(SHIPPED_LIKE).get("--vx-motion-ease"), ["cubic-bezier(.2,0,0,1)"], "values with parentheses are whole");
for (const [from, to, why] of [
  ["--vx-motion-reveal:.56s", "--vx-motion-reveal:560 ms", "a space before the unit"],
  ["--vx-motion-reveal:.56s", "--vx-motion-reveal:calc(1s/2)", "a calc()"],
  ["--vx-motion-sweep:3.2s", "--vx-motion-sweep:3.2sec", "an unknown unit"],
  ["--vx-motion-type:70ms", "--vx-motion-type:0s", "a zero duration"],
  ["--vx-motion-bar:.52s", "--vx-motion-bar:var(--x)", "an indirection the engine cannot resolve"],
  ["--vx-pulse-w:40%", "--vx-pulse-w:12px", "a pulse width that is not a share"],
  ["--vx-bar-w:3px", "--vx-bar-w:thin", "a bar width wavePitch refuses"],
  ["--vx-motion-rise:.5em;", "", "a missing token"],
  ["--vx-motion-convo:12s;", "", "a missing home loop token (direction C)"],
  ["--vx-motion-rise-card:18px;", "--vx-motion-rise-card:;", "an empty card rise (direction C)"],
  ["--vx-motion-rest:1.4s;", "--vx-motion-rest:1.4s;--vx-motion-wobble:1s;", "a motion token the engine does not read"],
] as const) {
  const mutant = SHIPPED_LIKE.replace(from, to);
  assert.notEqual(mutant, SHIPPED_LIKE, `mutant applies: ${why}`);
  assert.ok(builtCssOffenders(mutant).length > 0, `mutant caught: ${why}`);
}
assert.deepEqual(builtCssOffenders(".a{color:red}"), ["no --vx-motion-* token in the CSS"]);
console.log("  ✓ mutation proofs (minified forms accepted; refused forms, missing and unknown tokens caught)");

// ── 2. The built CSS ────────────────────────────────────────────────────────
const nextDir = process.env.VOX_BUILT_DIR ? path.resolve(process.env.VOX_BUILT_DIR) : path.join(ROOT, ".next");
const staticDir = path.join(nextDir, "static");
if (!existsSync(path.join(nextDir, "BUILD_ID"))) loudSkip(`no production build at ${nextDir} (no BUILD_ID)`);
const files = cssFiles(staticDir);
const withMotion = files.filter((f) => readFileSync(f, "utf8").includes("--vx-motion-"));
if (withMotion.length === 0) loudSkip(`the build at ${nextDir} ships no --vx-motion-* token (${files.length} CSS files): it predates the motion layer or is not this tree`);
for (const f of withMotion) {
  const css = readFileSync(f, "utf8");
  const off = builtCssOffenders(css);
  assert.deepEqual(off, [], `${path.relative(nextDir, f)}: every token the engine reads parses as shipped`);
  const tokens = cssTokens(css);
  const shown = [...DURATION_KEYS.map((k) => MOTION_TOKENS[k]), ENGINE_CSS_TOKENS.pulseW].map((n) => `${n.replace("--vx-", "")}=${tokens.get(n)?.[0]}`).join(" ");
  console.log(`  ✓ ${path.relative(nextDir, f)} (build ${readFileSync(path.join(nextDir, "BUILD_ID"), "utf8").trim()}): ${shown}`);
}
console.log("vox-built-css: all assertions passed");
