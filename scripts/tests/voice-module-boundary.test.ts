// The voice module stays STANDALONE: no file under components/voice-module/ imports from a site (app/,
// components/vox/, components/bricks/, components/dashboard/), a site's messages (messages/, next-intl) or lib/.
// A type-only import is refused too: the module must stay portable as a whole.
// « You can separate only css » (Jonathan): the module holds NO colour value (a site's theme sets every --vm-*
// token), imports no CSS outside itself, and each site theme defines every token the module reads.
// Run with:  npx tsx scripts/tests/voice-module-boundary.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { REPO_ROOT, assertScanRead, scanSources } from "./helpers/source-scan";

const MODULE_DIR = "components/voice-module";
const FORBIDDEN_DIRS = ["app", "components/vox", "components/bricks", "components/dashboard", "messages", "lib"];
const FORBIDDEN_PACKAGES = ["next-intl"];

/** Every module specifier a source names: static / type / side-effect imports, re-exports, import(), require(). */
export function specifiers(src: string): string[] {
  const out: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[^'"`;]*?\bfrom\s*["']([^"']+)["']/g, // import x from "y", export * from "y"
    /\bimport\s*["']([^"']+)["']/g, // import "y"
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, // import("y")
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g, // require("y")
  ];
  for (const re of patterns) for (const m of src.matchAll(re)) out.push(m[1]);
  return out;
}

/** The repo-relative target of a specifier (null for a package), "@/x" and "./x" / "../x" resolved. */
function target(file: string, spec: string): string | null {
  if (spec.startsWith("@/")) return posix.normalize(spec.slice(2));
  if (spec.startsWith(".")) return posix.normalize(posix.join(posix.dirname(file), spec));
  return null;
}

/** The forbidden imports among `files` (repo-relative path → source), as "file → specifier". */
export function violations(files: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [file, src] of files) {
    for (const spec of specifiers(src)) {
      const t = target(file, spec);
      const bad =
        t !== null
          ? FORBIDDEN_DIRS.some((d) => t === d || t.startsWith(`${d}/`)) || t.startsWith("..") || (/\.css$/.test(t) && !t.startsWith(`${MODULE_DIR}/`))
          : FORBIDDEN_PACKAGES.some((p) => spec === p || spec.startsWith(`${p}/`)) || /\.css$/.test(spec);
      if (bad) out.push(`${file} → ${spec}`);
    }
  }
  return out;
}

// 1. The real tree: read it (and prove the scan saw it), then no forbidden import.
const scan = scanSources([MODULE_DIR], { ext: /\.(tsx?|css)$/ });
assertScanRead(scan, "voice-module boundary scan", {
  minFiles: 6,
  minPerRoot: 6,
  sentinels: [`${MODULE_DIR}/types.ts`, `${MODULE_DIR}/VoiceModule.tsx`, `${MODULE_DIR}/VoiceCards.tsx`, `${MODULE_DIR}/sample-player.ts`],
});
const real = new Map(scan.files.map((f) => [f, scan.text.get(f)!] as const));
// Presence control: the scanner sees the module's real imports (an empty specifier list would pass vacuously).
const realSpecs = [...real.values()].flatMap(specifiers);
assert.ok(realSpecs.includes("react"), "the scanner reads the module's real imports (react)");
assert.ok(realSpecs.includes("./types"), "the scanner reads the module's real imports (./types)");
assert.ok(realSpecs.includes("./voice-module.css"), "the scanner reads a side-effect import (./voice-module.css)");
assert.deepEqual(violations(real), [], "no file in components/voice-module/ imports from a site, messages, next-intl or lib/");
console.log(`✓ ${real.size} module files, ${realSpecs.length} imports, none crosses the boundary`);

// 2. The sensor: planted files (in memory, nothing written) importing across the boundary are each reported.
const PLANTED: Array<[string, string]> = [
  ['import { x } from "@/components/vox/x";', "@/components/vox/x"],
  ['import { x } from "../vox/x";', "../vox/x"],
  ['import type { X } from "@/components/bricks/voice/voice-client";', "@/components/bricks/voice/voice-client"],
  ['export { y } from "@/lib/voice/public";', "@/lib/voice/public"],
  ['import { useTranslations } from "next-intl";', "next-intl"],
  ['import "@/app/globals.css";', "@/app/globals.css"],
  ['const m = await import("@/messages/fr.json");', "@/messages/fr.json"],
  ['import { Tile } from "../dashboard/tile";', "../dashboard/tile"],
  // (b) no CSS from outside the module: neither theme, nor vox.css / globals.css, nor a package's sheet.
  ['import "@/components/bricks/voice/voice-module-theme.reception.css";', "@/components/bricks/voice/voice-module-theme.reception.css"],
  ['import "../bricks/voice/voice-module-theme.reception.css";', "../bricks/voice/voice-module-theme.reception.css"],
  ['import "@/app/vox-site/voice-module-theme.vox.css";', "@/app/vox-site/voice-module-theme.vox.css"],
  ['import "../../app/vox-site/vox.css";', "../../app/vox-site/vox.css"],
  ['import "@/app/globals.css";', "@/app/globals.css"],
  ['import "some-kit/dist/kit.css";', "some-kit/dist/kit.css"],
];
for (const [line, spec] of PLANTED) {
  const planted = new Map(real);
  planted.set(`${MODULE_DIR}/__planted__.tsx`, `"use client";\n${line}\n`);
  assert.deepEqual(violations(planted), [`${MODULE_DIR}/__planted__.tsx → ${spec}`], `the checker reports ${line}`);
}
// And an allowed sibling import stays allowed (the sensor does not just flag everything).
const sibling = new Map(real);
sibling.set(`${MODULE_DIR}/__planted__.tsx`, 'import { vmText } from "./messages";\nimport { useState } from "react";\n');
assert.deepEqual(violations(sibling), [], "a sibling + react import is not reported");
console.log(`✓ sensor (incl. (b) CSS outside the module): ${PLANTED.length} planted crossings each reported, a sibling import is not`);

// ── 3. (a) No colour value anywhere in the module ────────────────────────
const NAMED = "white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|cyan|magenta|teal|navy|silver|gold"; // `transparent` / `currentColor` are not a site colour: allowed
/** The colour literals in one source: hex, rgb()/rgba()/hsl()/hsla(), and a named colour in a colour property / utility. */
export function colourLiterals(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) out.push(m[0]);
  for (const m of src.matchAll(/(?<![a-zA-Z-])(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/g)) out.push(m[0]);
  // CSS: color / background / border… : <named>
  const prop = new RegExp(`\\b(?:color|background(?:-color)?|border(?:-[a-z]+)*-color|border|outline(?:-color)?|fill|stroke|accent-color|caret-color)\\s*:\\s*(?:${NAMED})\\b`, "gi");
  for (const m of src.matchAll(prop)) out.push(m[0]);
  // Tailwind: text-white, bg-black, ring-red-500…
  const util = new RegExp(`\\b(?:text|bg|border(?:-[setblrxy])?|ring|ring-offset|outline|fill|stroke|from|via|to|shadow|accent|caret|decoration|divide|placeholder)-(?:${NAMED})(?:-\\d{2,3})?\\b`, "g");
  for (const m of src.matchAll(util)) out.push(m[0]);
  return out;
}
const colourScan = scanSources([MODULE_DIR], { ext: /\.(tsx?|css)$/ });
const colourHits = colourScan.files.flatMap((f) => colourLiterals(colourScan.text.get(f)!).map((c) => `${f}: ${c}`));
assert.deepEqual(colourHits, [], "no colour literal under components/voice-module/ (a site theme sets every --vm-* token)");
// The sensor, in memory: each planted literal is reported.
for (const planted of [
  'className="bg-[#be185d]"',
  'className="shadow-[0_8px_40px_rgba(14,116,144,0.25)]"',
  "color: hsl(330 80% 40%);",
  'className="text-white"',
  "background-color: white;",
  "var(--vm-text, #18181b)",
]) {
  assert.ok(colourLiterals(planted).length > 0, `the colour sensor reports ${planted}`);
}
assert.deepEqual(colourLiterals('className="bg-[var(--vm-surface)] text-[var(--vm-text)] bg-transparent" fill="currentColor"'), [], "token references, transparent and currentColor are not literals");
console.log(`✓ (a) no colour literal in ${colourScan.files.length} module files; 6 planted literals each reported`);

// ── 4. (c) Each site theme defines EVERY token the module reads, scoped to its own site ──
// A global sheet imported by a component stays loaded across client navigations (Next 16 docs): a bare
// [data-voice-module] rule in one site's theme could reach the other site's module. So every rule of a site's
// theme sheet selects `[data-voice-site="<site>"] …` (the wrapper each mount sets), and only tokens defined in
// such a rule count.
const THEMES: Array<{ file: string; site: "reception" | "vox" }> = [
  { file: "components/bricks/voice/voice-module-theme.reception.css", site: "reception" },
  { file: "app/vox-site/voice-module-theme.vox.css", site: "vox" },
];
/** The vox-side utilities sheet also sets the focus inputs: its plain rules obey the same scoping. */
const SCOPED_SHEETS: Array<{ file: string; site: "reception" | "vox" }> = [...THEMES, { file: "app/vox-site/voice-module-utilities.vox.css", site: "vox" }];

/** The top-level rules of a sheet: selector list + body (comments stripped; at-rules such as @utility skipped). */
export function cssRules(css: string): Array<{ selectors: string[]; body: string }> {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Array<{ selectors: string[]; body: string }> = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf("{", i);
    if (open < 0) break;
    const head = src.slice(i, open).replace(/^[\s\S]*;/, "").trim();
    // The matching close brace (bodies may nest: @utility, @media…).
    let depth = 1;
    let j = open + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === "{") depth++;
      else if (src[j] === "}") depth--;
      j++;
    }
    if (!head.startsWith("@")) out.push({ selectors: head.split(",").map((x) => x.trim()), body: src.slice(open + 1, j - 1) });
    i = j;
  }
  return out;
}
/** The selectors of a sheet NOT scoped to `[data-voice-site="<site>"] `. */
export function unscopedSelectors(css: string, site: string): string[] {
  const scope = `[data-voice-site="${site}"] `;
  return cssRules(css).flatMap((r) => r.selectors.filter((sel) => !sel.startsWith(scope)));
}
/** The --vm-* tokens a site's theme defines, counting only rules scoped to that site. */
export function tokensDefined(css: string, site: string): Set<string> {
  const scope = `[data-voice-site="${site}"] `;
  const bodies = cssRules(css).filter((r) => r.selectors.every((sel) => sel.startsWith(scope))).map((r) => r.body);
  return new Set(bodies.flatMap((body) => [...body.matchAll(/(--vm-[a-z0-9-]+)\s*:/g)].map((m) => m[1])));
}
/** The --vm-* tokens a source reads (var(--vm-…)). */
export function tokensUsed(src: string): Set<string> {
  return new Set([...src.matchAll(/var\(\s*(--vm-[a-z0-9-]+)/g)].map((m) => m[1]));
}
/** The tokens `used` that a site's theme leaves undefined. */
export function missingTokens(used: ReadonlySet<string>, css: string, site: string): string[] {
  const defined = tokensDefined(css, site);
  return [...used].filter((t) => !defined.has(t)).sort();
}
const used = new Set(colourScan.files.flatMap((f) => [...tokensUsed(colourScan.text.get(f)!)]));
for (const t of ["--vm-accent", "--vm-female-bg", "--vm-radius-card", "--vm-font", "--vm-ring"]) {
  assert.ok(used.has(t), `presence control: the module's reads include ${t}`);
}
for (const { file, site } of THEMES) {
  const css = readFileSync(join(REPO_ROOT, file), "utf8");
  assert.ok(cssRules(css).length >= 1, `presence control: ${file} has rules`);
  assert.deepEqual(missingTokens(used, css, site), [], `${file} defines every token the module reads (scoped to ${site})`);
  // The sensor: the same sheet without one token → that token is reported.
  const dropped = css.replace(/^\s*--vm-female-text\s*:[^;]*;\s*$/m, "");
  assert.notEqual(dropped, css, `${file}: the planted removal applies`);
  assert.deepEqual(missingTokens(used, dropped, site), ["--vm-female-text"], `${file}: a missing token is reported`);
  // Tokens defined under the wrong scope do not count: the whole sheet rescoped to the other site → all missing.
  const other = site === "vox" ? "reception" : "vox";
  const rescoped = css.split(`[data-voice-site="${site}"]`).join(`[data-voice-site="${other}"]`);
  assert.equal(missingTokens(used, rescoped, site).length, used.size, `${file}: tokens under another site's scope do not count`);
}
console.log(`✓ (c) both themes define all ${used.size} tokens the module reads, under their own scope; a dropped token is reported`);

// ── 5. (d) Every rule of a site sheet is scoped to that site's data-voice-site ──
for (const { file, site } of SCOPED_SHEETS) {
  const css = readFileSync(join(REPO_ROOT, file), "utf8");
  assert.deepEqual(unscopedSelectors(css, site), [], `${file}: every rule is under [data-voice-site="${site}"]`);
  // The sensors: a planted bare [data-voice-module] rule, and a rule scoped to the OTHER site, are each reported.
  const bare = `${css}\n[data-voice-module] { --vm-accent: var(--vm-text); }\n`;
  assert.deepEqual(unscopedSelectors(bare, site), ["[data-voice-module]"], `${file}: a planted bare [data-voice-module] rule is reported`);
  const other = site === "vox" ? "reception" : "vox";
  const wrong = `${css}\n[data-voice-site="${other}"] [data-voice-module] { --vm-accent: var(--vm-text); }\n`;
  assert.deepEqual(unscopedSelectors(wrong, site), [`[data-voice-site="${other}"] [data-voice-module]`], `${file}: a rule scoped to the other site is reported`);
  const list = `${css}\n[data-voice-site="${site}"] [data-voice-module], [data-voice-module] .vm-card { color: inherit; }\n`;
  assert.deepEqual(unscopedSelectors(list, site), ["[data-voice-module] .vm-card"], `${file}: an unscoped member of a selector list is reported`);
}
console.log(`✓ (d) ${SCOPED_SHEETS.length} site sheets fully scoped; planted bare / other-site / list rules each reported`);

// ── 6. The module lays out by its OWN width: no screen-width breakpoint anywhere under components/voice-module/ ──
// (sm: md: lg: xl: 2xl:, their max-* forms, and arbitrary min-[…]: / max-[…]:). Container variants (@sm:, @md:,
// @3xl:, @min-[…]:) are the module's way: it is mounted in a ~33rem tile on reception at any viewport.
export function viewportBreakpoints(src: string): string[] {
  const re = /(?<![@\w\-[])(?:(?:max-)?(?:sm|md|lg|xl|2xl)|(?:min|max)-\[[^\]\s]+\]):[^\s"'`]*/g;
  return [...src.matchAll(re)].map((m) => m[0]);
}
const bpHits = colourScan.files.flatMap((f) => viewportBreakpoints(colourScan.text.get(f)!).map((c) => `${f}: ${c}`));
assert.deepEqual(bpHits, [], "no screen-width breakpoint in any file under components/voice-module/");
const nestedFiles = colourScan.files.filter((f) => f.split("/").length > 3);
assert.ok(nestedFiles.length >= 2, `presence control: the scan reads the nested folders (${nestedFiles.length} files)`);
const containerUses = colourScan.files.flatMap((f) => [...colourScan.text.get(f)!.matchAll(/@(?:xs|sm|md|3xl):[^\s"'`]+/g)].map((m) => m[0]));
assert.ok(containerUses.length >= 8, `presence control: the module's container variants are seen (${containerUses.length})`);
// The sensor, in memory: planted breakpoints in a NESTED file are each reported; container variants are not.
for (const [planted, hit] of [
  ['<div className="grid md:grid-cols-2" />', "md:grid-cols-2"],
  ['<div className="max-lg:hidden" />', "max-lg:hidden"],
  ['<div className="min-[40rem]:flex" />', "min-[40rem]:flex"],
  ['<div className={`p-5 sm:p-6`} />', "sm:p-6"],
  ['<div className="2xl:gap-4" />', "2xl:gap-4"],
] as const) {
  const files = new Map(real).set(`${MODULE_DIR}/more-fields/__planted__.tsx`, planted);
  const hits = [...files].flatMap(([f, src]) => viewportBreakpoints(src).map((c) => `${f}: ${c}`));
  assert.deepEqual(hits, [`${MODULE_DIR}/more-fields/__planted__.tsx: ${hit}`], `the breakpoint sensor reports ${hit} in a nested file`);
}
assert.deepEqual(viewportBreakpoints('className="@sm:grid-cols-2 @md:flex-row @3xl:col-span-1 @min-[30rem]:p-6 max-w-72 min-w-0"'), [], "container variants and max-w / min-w utilities are not breakpoints");
console.log(`✓ no screen-width breakpoint in ${colourScan.files.length} module files (${containerUses.length} container variants); 5 planted in a nested file each reported`);

// The lists: Safari's own drawing ignores min-height (20 px high), and an iPhone zooms in on text under 16 px.
{
  const rule = cssRules(readFileSync(join(REPO_ROOT, MODULE_DIR, "voice-module.css"), "utf8")).filter((r) => r.selectors.includes("[data-voice-module] .vm-select"));
  assert.equal(rule.length, 1, "one rule draws the lists");
  assert.match(rule[0].body, /(^|[;\s])appearance:\s*none/, "drawn here, not by the browser");
  assert.match(rule[0].body, /font-size:\s*1rem/, "16 px text");
  assert.match(rule[0].body, /background-image:\s*var\(--vm-select-arrow, conic-gradient\([^;]*currentColor/, "a theme that sets no arrow still gets one, in the text's colour");
  const lists = [...colourScan.text].flatMap(([f, src]) => (/<select\s/.test(src) ? [[f, src] as const] : []));
  assert.ok(lists.length >= 3, "presence control: the module has lists");
  for (const [f, src] of lists) assert.ok(src.includes("vm-select"), `${f}: its list has the class`);
  assert.match(colourScan.text.get(`${MODULE_DIR}/VoiceModule.tsx`) ?? "", /`vm-select min-h-11 /, "44 px at least");
  console.log("✓ the lists are drawn by the module: 44 px, 16 px");
}

console.log("\nvoice-module-boundary: all passed");
