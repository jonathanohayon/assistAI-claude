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

// ── 6. Direction C (VP 13/12): control boundaries and the primary hover ────
// WCAG 1.4.11: a control's RESTING boundary is ≥ 3:1 against every ground it
// sits on (a white card, the #f6f6f2 page, the #f1f1ec inset), computed from
// the :root tokens (composite tokens followed: --vx-border-field → its colour).
/** A token's colour (#hex or rgba()), following var() and composite tokens to their last colour. */
function tokenColour(name: string, seen = new Set<string>()): string | null {
  const v = root[name];
  if (!v || seen.has(name)) return null;
  seen.add(name);
  if (/^#[0-9a-f]{6}$/i.test(v) || /^rgba?\(/.test(v)) return v;
  for (const m of [...v.matchAll(/var\((--vx-[a-z0-9-]+)\)/g)].reverse()) {
    const c = tokenColour(m[1], seen);
    if (c) return c;
  }
  return null;
}
/** The colour a rule's boundary declaration is drawn in (box-shadow: its first layer). */
function boundaryColour(sheet: string, sel: string, prop: "border" | "box-shadow"): string | null {
  const src = sheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const at = src.search(new RegExp(`(^|[\\s}])${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")} \\{`));
  if (at < 0) return null;
  const body = src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
  const decl = body.match(new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+);`));
  if (!decl) return null;
  const layer = prop === "box-shadow" ? decl[1].split(",")[0] : decl[1];
  for (const m of [...layer.matchAll(/var\((--vx-[a-z0-9-]+)\)/g)].reverse()) {
    const c = tokenColour(m[1]);
    if (c) return c;
  }
  return null;
}
const CONTROLS: [string, string, "border" | "box-shadow"][] = [
  ["field / select", ".vx-input, .vx-select select", "border"],
  ["secondary (white) pill button", ".vx-btn--secondary", "box-shadow"],
  ["choice row", ".vx-voices__row", "border"],
  ["switch track", ".vx-switch__track", "box-shadow"],
  ["copy value", ".vx-copy__value", "border"],
  ["style scale stop", ".vx-acct-scale__dot", "border"],
  // VP 14/12: the try card's pressed chip takes the choice rows' selected state (ink edge on the white card)
  ["try card's pressed chip", '.vx-try__chips .vx-btn[aria-pressed="true"]', "box-shadow"],
];
const GROUNDS = ["--vx-surface-raised", "--vx-surface", "--vx-surface-inset"];
assert.equal(root["--vx-surface-inset"], "#f1f1ec", "the inset tint");
function boundaryOffenders(sheet: string): string[] {
  const out: string[] = [];
  for (const [name, sel, prop] of CONTROLS) {
    const c = boundaryColour(sheet, sel, prop);
    if (!c) {
      out.push(`${name}: no boundary colour found`);
      continue;
    }
    for (const g of GROUNDS) {
      const r = contrast(c, root[g]);
      if (r < 3) out.push(`${name}: ${c} on ${g} = ${r.toFixed(2)}`);
    }
  }
  return out;
}
assert.deepEqual(boundaryOffenders(css), [], "every control's resting boundary ≥ 3:1 on white, page and inset");
for (const [from, to] of [
  ["border: var(--vx-border-mark) solid var(--vx-line-strong);\n    border-radius: var(--vx-radius-row);", "border: var(--vx-border-mark) solid var(--vx-line);\n    border-radius: var(--vx-radius-row);"],
  ["box-shadow:\n      var(--vx-ring-mark) var(--vx-line-strong),\n      var(--vx-shadow-rest);", "box-shadow:\n      var(--vx-ring-mark) var(--vx-line),\n      var(--vx-shadow-rest);"],
]) {
  assert.ok(css.includes(from), "the mutant applies");
  assert.ok(boundaryOffenders(css.replace(from, to)).length > 0, `boundary mutant caught: ${to.split("\n")[0]}`);
}
// VP 14/12: the try card's pressed chip = the choice rows' SELECTED state, by the same tokens
// (yellow fill, ink text, ink edge), and its pairs: ink on yellow ≥ 4.5 (text), the ink edge on the white card ≥ 3.
{
  const ruleBody = (sel: string) => {
    const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const at = src.indexOf(`${sel} {`);
    assert.ok(at >= 0, `rule ${sel}`);
    return src.slice(src.indexOf("{", at) + 1, src.indexOf("}", at));
  };
  const row = ruleBody(".vx-voices__row:has(input:checked)");
  const chip = ruleBody('.vx-try__chips .vx-btn[aria-pressed="true"]');
  for (const decl of ["background: var(--vx-signal);", "color: var(--vx-on-signal);"]) {
    assert.ok(row.includes(decl), `the choice row's selected state: ${decl}`);
    assert.ok(chip.includes(decl), `the pressed chip reuses it: ${decl}`);
  }
  assert.match(row, /border-color: var\(--vx-on-signal\);/, "the choice row's ink edge");
  assert.match(chip, /box-shadow:\s*var\(--vx-ring-mark\) var\(--vx-on-signal\),/, "the pressed chip's ink edge (the secondary's ring, in ink)");
  assert.doesNotMatch(chip, /transform|translate/, "no lift on the pressed chip");
  const text = contrast(root["--vx-on-signal"], root["--vx-signal"]);
  const edge = contrast(boundaryColour(css, '.vx-try__chips .vx-btn[aria-pressed="true"]', "box-shadow")!, root["--vx-surface-raised"]);
  assert.ok(text >= 4.5, `pressed chip: ink on yellow = ${text.toFixed(2)} (AA 4.5)`);
  assert.ok(edge >= 3, `pressed chip: the ink edge on the white card = ${edge.toFixed(2)} (≥ 3)`);
  assert.equal(text.toFixed(2), "12.01");
  assert.equal(edge.toFixed(2), "16.96");
  // mutant: a pale edge on the pressed chip is caught by the boundary sensor
  const pale = css.replace(/(\.vx-try__chips \.vx-btn\[aria-pressed="true"\] \{[^}]*?)var\(--vx-ring-mark\) var\(--vx-on-signal\)/, "$1var(--vx-ring-mark) var(--vx-line)");
  assert.notEqual(pale, css, "the pale-edge mutant applies");
  assert.ok(boundaryOffenders(pale).some((o) => o.startsWith("try card's pressed chip")), "mutant caught: a pale pressed-chip edge");
}
// The primary button's hover: a darker ultramarine, white text kept ≥ 4.5 (12.59).
assert.equal(root["--vx-accent-hover"], "#1418a0");
assert.notEqual(root["--vx-accent-hover"], root["--vx-accent"], "a visible change on hover");
assert.ok(contrast(root["--vx-on-accent"], root["--vx-accent-hover"]) >= 4.5, "white on the hover ultramarine ≥ 4.5");
assert.equal(contrast(root["--vx-on-accent"], root["--vx-accent-hover"]).toFixed(2), "12.59");
assert.match(css, /\.vx-btn--primary:hover \{\s*background: var\(--vx-accent-hover\);\s*box-shadow: var\(--vx-shadow-primary-hover\);/);

// ── 7. PR 4b (VP 14/12): the agent page's ultramarine header ──────────────
// Flat ultramarine (no gradient), white text, the number in yellow display
// type, the status marks and « Tester au micro », the yellow pill. Each
// on-ultramarine variant is a kit token, measured here on --vx-accent:
// text ≥ 4.5, every control boundary / state mark ≥ 3.
{
  const A = root["--vx-accent"];
  const col = (k: string) => tokenColour(`--vx-${k}`)!;
  const headRule = (sel: string) => {
    const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const i = src.indexOf(`${sel} {`);
    assert.ok(i >= 0, `rule ${sel}`);
    return src.slice(src.indexOf("{", i) + 1, src.indexOf("}", i));
  };
  // The header's ground is the accent role pair (flat), never a gradient.
  assert.match(css, /\.vx-agent-head \{[^}]*border-radius: var\(--vx-radius-card\);/, "the header is a kit card");
  assert.doesNotMatch(headRule(".vx-agent-head"), /gradient|background:/, "no gradient, no ground of its own (data-ground=\"accent\")");
  const TEXT_ON_ACCENT: [string, string][] = [
    ["white text (name, word, lines)", "on-accent"],
    ["the lines and the mic's notes", "on-accent-muted"],
    ["the number, yellow display type", "on-accent-number"],
  ];
  const MARKS_ON_ACCENT: [string, string][] = [
    ["the yellow pill (« Tester au micro »)", "signal"],
    ["the online dot", "on-accent-number"],
    ["the off / setup dot's ring", "on-accent-muted"],
    ["the unreachable dot", "on-accent-alert"],
  ];
  for (const [what, k] of TEXT_ON_ACCENT) {
    const r = contrast(col(k), A);
    assert.ok(r >= 4.5, `${what}: --vx-${k} on ultramarine = ${r.toFixed(2)} (AA 4.5)`);
  }
  for (const [what, k] of MARKS_ON_ACCENT) {
    const r = contrast(col(k), A);
    assert.ok(r >= 3, `${what}: --vx-${k} on ultramarine = ${r.toFixed(2)} (≥ 3)`);
  }
  assert.ok(contrast(col("on-signal"), col("signal")) >= 4.5, "the pill's ink on yellow (and the unsaved note)");
  assert.equal(contrast(col("on-accent-number"), A).toFixed(2), "7.37");
  assert.equal(contrast(col("on-accent-alert"), A).toFixed(2), "7.60");
  // The CSS reads the tokens (no literal), where they are drawn.
  assert.match(headRule(".vx-agent-head__number"), /color: var\(--vx-on-accent-number\);/);
  assert.match(headRule('.vx-agent-head__dot[data-look="unreachable"]'), /background: var\(--vx-on-accent-alert\);/);
  assert.match(headRule(".vx-agent-head__dot"), /background: var\(--vx-on-accent-number\);/);
  assert.match(headRule(".vx-btn--signal"), /background: var\(--vx-signal\);/, "the header's action is the kit's yellow pill");
  // The « i » on ultramarine (the mic's note, VP 14/12): its ring and glyph are the ground's white (≥ 3 as a
  // control boundary, ≥ 4.5 as the glyph), and open it inverts on the same pair.
  assert.match(css, /\[data-ground="accent"\] \.vx-infotip__btn \{\s*color: var\(--vx-on-ground\);/, "the « i » on ultramarine reads the ground's white");
  assert.match(css, /\[data-ground="accent"\] \.vx-infotip__btn\[aria-expanded="true"\] > span \{\s*background: var\(--vx-on-ground\);\s*color: var\(--vx-ground\);/, "open: the white disc, ultramarine glyph");
  assert.ok(contrast(col("on-accent"), A) >= 4.5, "the « i » ring + glyph on ultramarine (10.40)");
  assert.ok(contrast(root["--vx-accent"], root["--vx-accent"]) < 3, "mutant: the kit's ultramarine « i » on ultramarine is caught (1.00)");
  // Mutants: an ink number, a red unreachable dot (the danger colour on ultramarine) fail.
  assert.ok(contrast(root["--vx-on-surface"], A) < 4.5, "mutant: ink on ultramarine is caught (1.63)");
  assert.ok(contrast(root["--vx-danger"], A) < 3, "mutant: the danger red as a mark on ultramarine is caught (1.93)");
}

console.log("vox-tokens: all assertions passed");
