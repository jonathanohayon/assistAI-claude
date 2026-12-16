// The voice module stays STANDALONE: no file under components/voice-module/ imports from a site (app/,
// components/vox/, components/bricks/, components/dashboard/), a site's messages (messages/, next-intl) or lib/.
// A type-only import is refused too: the module must stay portable as a whole.
// Run with:  npx tsx scripts/tests/voice-module-boundary.test.ts

import assert from "node:assert/strict";
import { posix } from "node:path";

import { assertScanRead, scanSources } from "./helpers/source-scan";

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
          ? FORBIDDEN_DIRS.some((d) => t === d || t.startsWith(`${d}/`)) || t.startsWith("..")
          : FORBIDDEN_PACKAGES.some((p) => spec === p || spec.startsWith(`${p}/`));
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
console.log(`✓ sensor: ${PLANTED.length} planted crossings each reported, a sibling import is not`);

console.log("\nvoice-module-boundary: all passed");
