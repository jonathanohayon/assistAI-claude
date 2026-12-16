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

// ── 4. (c) Each site theme defines EVERY token the module reads ──────────
const THEMES = ["components/bricks/voice/voice-module-theme.reception.css", "app/vox-site/voice-module-theme.vox.css"];
/** The --vm-* tokens a source reads (var(--vm-…)). */
export function tokensUsed(src: string): Set<string> {
  return new Set([...src.matchAll(/var\(\s*(--vm-[a-z0-9-]+)/g)].map((m) => m[1]));
}
/** The --vm-* tokens a theme sheet defines (--vm-…: value). */
export function tokensDefined(css: string): Set<string> {
  return new Set([...css.matchAll(/(--vm-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
}
/** The tokens `used` that `css` leaves undefined. */
export function missingTokens(used: ReadonlySet<string>, css: string): string[] {
  const defined = tokensDefined(css);
  return [...used].filter((t) => !defined.has(t)).sort();
}
const used = new Set(colourScan.files.flatMap((f) => [...tokensUsed(colourScan.text.get(f)!)]));
for (const t of ["--vm-accent", "--vm-female-bg", "--vm-radius-card", "--vm-font", "--vm-ring"]) {
  assert.ok(used.has(t), `presence control: the module's reads include ${t}`);
}
for (const theme of THEMES) {
  const css = readFileSync(join(REPO_ROOT, theme), "utf8");
  assert.match(css, /\[data-voice-module\]\s*\{/, `${theme} sets its tokens on [data-voice-module]`);
  assert.deepEqual(missingTokens(used, css), [], `${theme} defines every token the module reads`);
  // The sensor: the same sheet without one token → that token is reported.
  const dropped = css.replace(/^\s*--vm-female-text\s*:[^;]*;\s*$/m, "");
  assert.notEqual(dropped, css, `${theme}: the planted removal applies`);
  assert.deepEqual(missingTokens(used, dropped), ["--vm-female-text"], `${theme}: a missing token is reported`);
}
console.log(`✓ (c) both themes define all ${used.size} tokens the module reads; a dropped token is reported`);

console.log("\nvoice-module-boundary: all passed");
