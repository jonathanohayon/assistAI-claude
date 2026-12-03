// F: the vox theme is token-driven.
//   - vox.css holds no literal visual value outside its token blocks, and no
//     vox TSX holds an arbitrary visual utility value;
//   - the role sheet: every role the kit reads is defined in :root, and the
//     Tailwind mirror (@theme) names no colour today's theme also names;
//   - the four skin slots (Hero, SignalPath, LimitRule, Wordmark) are imported
//     from components/vox/skin only;
//   - the dark-theme PROOF: a block that only redefines role tokens, whose
//     text/ground pairs are AA, and that nothing in the UI switches on;
//   - each rule is shown to fail on a mutant.
// Mock data only. Run with:  npx tsx scripts/tests/vox-tokens.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { voxSources } from "./lib/vox-import-guard";
import { arbitraryVisualOffenders, contrast, literalVisualOffenders, tokenBlock } from "./lib/vox-source-rules";

const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
const sources = voxSources(ROOT);
const rel = (f: string) => path.relative(ROOT, f);

// ── 1. No literal visual value outside the token blocks ─────────────────────
assert.deepEqual(literalVisualOffenders(css), [], "vox.css: visual values come from tokens");
assert.deepEqual(arbitraryVisualOffenders(sources), [], "vox TSX: no arbitrary visual utility value");
// The rule sees the kit (a smoke check: the stylesheet is long and token-read).
assert.ok((css.match(/var\(--vx-text-/g) ?? []).length > 100, "type sizes are read from tokens");

// ── 2. The role sheet ───────────────────────────────────────────────────────
const root = tokenBlock(css, ":root");
const ROLES = [
  "surface", "surface-raised", "on-surface", "on-surface-muted", "on-surface-disabled",
  "accent", "on-accent", "on-accent-muted", "inverse", "on-inverse", "signal", "on-signal",
  "danger", "on-danger", "danger-tint", "line", "line-strong", "line-grid", "line-on-signal", "line-on-accent",
  "backdrop", "focus-ring", "focus-outline",
] as const;
for (const r of ROLES) assert.ok(root[`--vx-${r}`], `role --vx-${r} defined`);
// Every --vx-* the stylesheet reads is defined (the font sources come from next/font).
const defined = new Set([...css.matchAll(/(--vx-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const read = new Set([...css.matchAll(/var\((--vx-[a-z0-9-]+)/g)].map((m) => m[1]));
const fromNextFont = ["--vx-font-display-src", "--vx-font-mono-src", "--vx-font-body-src"];
assert.deepEqual([...read].filter((v) => !defined.has(v) && !fromNextFont.includes(v)), [], "no undefined token read");
// The layout sets exactly the font source variables the sheet reads.
const layout = readFileSync(path.join(ROOT, "app/vox-site/[locale]/layout.tsx"), "utf8");
assert.deepEqual([...layout.matchAll(/variable: "(--[a-z-]+)"/g)].map((m) => m[1]), ["--vx-font-display-src", "--vx-font-mono-src"]);
assert.match(root["--vx-font-text"], /^var\(--vx-font-body-src, var\(--vx-font-display-src\)\)/, "body face falls back to the display face");
// Grounds are role pairs: Band's type and the CSS agree.
const band = readFileSync(path.join(ROOT, "components/vox/Band.tsx"), "utf8");
assert.match(band, /export type Ground = "surface" \| "raised" \| "accent" \| "inverse" \| "signal";/);
for (const g of ["surface", "raised", "accent", "inverse", "signal"]) {
  assert.match(css, new RegExp(`\\[data-ground="${g}"\\] \\{\\s*--vx-ground: var\\(--vx-[a-z-]+\\);\\s*--vx-on-ground: var\\(--vx-[a-z-]+\\);`), `ground ${g} = a role pair`);
}
assert.match(css, /\[data-ground\] \{\s*background: var\(--vx-ground\);\s*color: var\(--vx-on-ground\);/);
// The Tailwind mirror: no colour name shared with today's theme (today's
// build scans this repo for theme variable names).
const themeNames = (src: string) => new Set([...src.matchAll(/(--color-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const today = themeNames(readFileSync(path.join(ROOT, "app/globals.css"), "utf8"));
const vox = themeNames(css.slice(css.indexOf("@theme inline")));
assert.ok(vox.size >= 10);
assert.deepEqual([...vox].filter((n) => today.has(n)), [], "no @theme colour shared with today's theme");

// ── 3. Skin slots ───────────────────────────────────────────────────────────
const SLOTS = { Hero: "Hero", SignalPath: "SignalPath", LimitRule: "LimitRule", Wordmark: "Wordmark" } as const;
const skin = readFileSync(path.join(ROOT, "components/vox/skin/index.ts"), "utf8");
// A slot is one export line; a re-skin points it at another file (J1: Hero → ../PromiseHero).
for (const s of Object.keys(SLOTS)) assert.match(skin, new RegExp(`^export \\{ ${s} \\} from "\\.\\./[A-Z][A-Za-z]*";$`, "m"), `slot ${s}`);
for (const s of Object.keys(SLOTS)) assert.equal(skin.match(new RegExp(`^export \\{ ${s} \\}`, "gm"))?.length, 1, `slot ${s} exported once`);
/** Value imports of a slot from anywhere but the skin (types are fine). */
function slotBypass(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (/components\/vox\/skin\/index\.ts$/.test(file)) continue;
    for (const m of src.matchAll(/^import \{([^}]*)\} from "([^"]+)";$/gm)) {
      const names = m[1].split(",").map((x) => x.trim()).filter((x) => x && !x.startsWith("type "));
      const fromSkin = /(?:^|\/)skin$/.test(m[2]);
      for (const n of names) if (n in SLOTS && !fromSkin) out.push(`${rel(file)}: ${n} from ${m[2]}`);
    }
  }
  return out;
}
assert.deepEqual(slotBypass(sources), [], "slots are imported from components/vox/skin only");
for (const [file, name] of [["app/vox-site/[locale]/page.tsx", "Hero"], ["components/vox/Shell.tsx", "Wordmark"], ["components/vox/sections.tsx", "SignalPath"], ["components/vox/Hero.tsx", "LimitRule"]]) {
  // J2: sections.tsx reads two slots in one import ({ LimitRule, SignalPath }).
  assert.match(readFileSync(path.join(ROOT, file), "utf8"), new RegExp(`import \\{ (?:[A-Za-z]+, )*${name}(?:, [A-Za-z]+)* \\} from "(?:\\./|@/components/vox/)skin";`), `${file} reads ${name} from the skin`);
}

// ── 4. Dark-theme proof ─────────────────────────────────────────────────────
const DARK = ':root[data-vx-theme="dark"]';
const dark = tokenBlock(css, DARK);
assert.ok(Object.keys(dark).length >= 15, "the dark block exists");
assert.deepEqual(Object.keys(dark).filter((k) => !ROLES.includes(k.slice(5) as (typeof ROLES)[number])), [], "the dark block only redefines role tokens");
// The pairs the kit sets (text on ground), AA 4.5 for text, 3 for rules and rings.
const T = (k: string) => dark[`--vx-${k}`] ?? root[`--vx-${k}`];
const TEXT_PAIRS = [
  ["on-surface", "surface"], ["on-surface", "surface-raised"], ["on-surface-muted", "surface"], ["on-surface-muted", "surface-raised"],
  ["accent", "surface"], ["accent", "surface-raised"], ["on-accent", "accent"], ["on-accent-muted", "accent"],
  ["on-inverse", "inverse"], ["on-signal", "signal"], ["danger", "surface"], ["danger", "surface-raised"], ["on-danger", "danger"],
  ["on-surface", "danger-tint"],
] as const;
for (const [fg, bg] of TEXT_PAIRS) {
  for (const [name, get] of [["v1", (k: string) => root[`--vx-${k}`]], ["dark", T]] as const) {
    const r = contrast(get(fg), get(bg));
    assert.ok(r >= 4.5, `${name}: ${fg} on ${bg} = ${r.toFixed(2)} (AA 4.5)`);
  }
}
for (const [fg, bg] of [["line-strong", "surface"], ["focus-outline", "surface"], ["focus-ring", "surface"], ["on-surface-disabled", "surface"]] as const) {
  assert.ok(contrast(T(fg), T(bg)) >= 3, `dark: ${fg} on ${bg} ≥ 3`);
}
// Not shipped: nothing in the vox tree sets the attribute.
assert.deepEqual(sources.filter((s) => /data-vx-theme/.test(s.src) && !/vox\.css$/.test(s.file)).map((s) => rel(s.file)), [], "no theme switch in the UI");

// ── 5. Mutation proofs ──────────────────────────────────────────────────────
const sheet = ":root{--vx-a:13px;--vx-c:#fff}@theme inline{--text-x:1rem}@media (min-width:56.25rem){:root{--vx-gutter:24px}}";
assert.deepEqual(literalVisualOffenders(sheet), [], "token blocks may hold literals");
for (const bad of [
  ".a{font-size:13px}", ".a{font-weight:600}", ".a{line-height:1.4}", ".a{letter-spacing:-0.01em}", ".a{font:600 1rem/1.2 var(--vx-font-text)}",
  ".a{font-stretch:125%}", ".a{border:1px solid var(--vx-line)}", ".a{border-block-start:3px solid var(--vx-accent)}", ".a{border-inline-start-width:2px}",
  ".a{outline:3px solid var(--vx-x)}", ".a{outline-offset:-3px}", ".a{box-shadow:inset 0 0 0 1.5px var(--vx-accent)}", ".a{text-decoration-thickness:2px}",
  ".a{text-underline-offset:5px}", ".a{color:#0c0f5c}", ".a{background:rgba(0,0,0,.5)}", ".a{color:white}", ".a{--vx-ground:#fff}",
  "@media (min-width:56.25rem){.a{font-size:1.2rem}}", ":root{--vx-a:1px} .a{line-height:1}",
]) {
  assert.equal(literalVisualOffenders(sheet + bad).length, 1, `literal mutant caught: ${bad}`);
}
for (const ok of [
  ".a{font-size:var(--vx-text-ui)}", ".a{font:var(--vx-weight-medium) var(--vx-text-ui)/var(--vx-lh-ui) var(--vx-font-text)}", ".a{border:0}",
  ".a{outline-offset:calc(-1 * var(--vx-focus-offset))}", ".a{box-shadow:0 0 0 var(--vx-focus-w) var(--vx-focus-ring)}", ".a{letter-spacing:0}",
  ".a{padding:12px 22px;width:38px;inset-block:-7px;max-width:26rem}", ".a{color:inherit;background:transparent}", ".a{--vx-ground:var(--vx-surface)}",
  ".a{border:var(--vx-caret) solid transparent}", ".a{font:inherit}",
]) {
  assert.deepEqual(literalVisualOffenders(sheet + ok), [], `allowed: ${ok}`);
}
const F = (src: string) => [{ file: path.join(ROOT, "components/vox/X.tsx"), src }];
for (const bad of [
  `<p className="vx:text-[1.75rem]"/>`, `<p className="vx:leading-[1.05]"/>`, `<p className="vx:border-b-[3px]"/>`, `<p className="vx:min-h-[44px]"/>`,
  `<p className="vx:wide:tracking-[-0.01em]"/>`, `<p className="vx:bg-[#fff]"/>`, `<p className="vx:shadow-[0_0_0_1px_red]"/>`, `<p className="vx:font-[600]"/>`,
  `<p className="vx:text-(--my-size)"/>`,
]) {
  assert.equal(arbitraryVisualOffenders(F(bad)).length, 1, `tsx mutant caught: ${bad}`);
}
for (const ok of [`<p className="vx:max-w-[48em]"/>`, `<p className="vx:border-b-(length:--vx-border-heavy-w)"/>`, `<p className="vx:min-h-(--vx-hit)"/>`, `<p className="vx:text-h2-compact"/>`]) {
  assert.deepEqual(arbitraryVisualOffenders(F(ok)), [], `tsx allowed: ${ok}`);
}
assert.deepEqual(slotBypass(F(`import { Hero } from "@/components/vox/skin";\nimport type { LimitMark } from "./LimitRule";`)), []);
assert.equal(slotBypass(F(`import { LimitRule } from "./LimitRule";`)).length, 1, "slot bypass mutant caught");
assert.equal(slotBypass(F(`import { Wordmark, SkipLink } from "./Shell";`)).length, 1, "slot bypass mutant caught (Wordmark)");
assert.throws(() => assert.ok(contrast("#8c8eb6", "#f1f1ec") >= 4.5), "contrast check fails a weak pair");
assert.ok(Math.abs(contrast("#ffffff", "#000000") - 21) < 1e-9);

console.log("vox-tokens: all assertions passed");
