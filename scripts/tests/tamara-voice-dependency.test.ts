// Build-time proof: tamara-voice is installed from the v0.4.1 release asset
// (resolved over https, integrity pinned, no git or ssh), and the web imports
// it only from the files listed in ALLOWED_IMPORTERS below (a new importer
// is added there consciously), never from a client component.
// Checks the installed package and the lock, never its runtime code.
// Run with:  npx tsx scripts/tests/tamara-voice-dependency.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const rootRequire = createRequire(path.join(ROOT, "package.json"));

const ASSET_URL =
  "https://github.com/jonathanohayon/tamara-voice/releases/download/v0.4.1/tamara-voice-0.4.1.tgz";

// ── The installed package ───────────────────────────────────────────────
const pkgPath = rootRequire.resolve("tamara-voice/package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
  name: string;
  version: string;
  type?: string;
  exports: Record<string, { import?: string } | string>;
};
assert.equal(pkg.name, "tamara-voice");
assert.equal(pkg.version, "0.4.1");

// Its dist entry ships in the tarball (no build step on install).
const rootExport = pkg.exports["."];
assert.ok(typeof rootExport === "object" && rootExport.import, "root export has an import entry");
const entry = path.join(path.dirname(pkgPath), rootExport.import!);
assert.ok(existsSync(entry), `dist entry exists: ${entry}`);

// ── zod: one copy for the web and tamara-voice ──────────────────────────
// The web is on zod 4; tamara-voice asks for ^4.6.7, so npm dedupes it onto
// the web's copy: the same zod/package.json resolves from both places.
const webZodPath = rootRequire.resolve("zod/package.json");
const webZod = JSON.parse(readFileSync(webZodPath, "utf8")) as { version: string };
assert.match(webZod.version, /^4\./, `web zod is 4.x, got ${webZod.version}`);
const voiceZodPath = createRequire(pkgPath).resolve("zod/package.json");
assert.equal(voiceZodPath, webZodPath, "tamara-voice's zod is deduped onto the web's");

// ── The lock: the release asset bytes over https ───────────────────────
const lockText = readFileSync(path.join(ROOT, "package-lock.json"), "utf8");
const lock = JSON.parse(lockText) as {
  packages: Record<string, { version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> }>;
};
assert.equal(lock.packages[""].dependencies?.["tamara-voice"], ASSET_URL, "root dependency is the release asset");
const locked = lock.packages["node_modules/tamara-voice"];
assert.ok(locked, "lock has node_modules/tamara-voice");
assert.equal(locked.version, "0.4.1");
assert.equal(locked.resolved, ASSET_URL);
assert.match(locked.integrity ?? "", /^sha512-zgAe4jOnYUUL\/mwFgFJECP0/);
assert.equal(lock.packages["node_modules/tamara-voice/node_modules/zod"], undefined, "no nested zod copy");
assert.ok(!lockText.includes("git+ssh"), "no git+ssh anywhere in the lock");
assert.ok(!/"resolved":\s*"git\+/.test(lockText), "no git-resolved package in the lock");

// ── Source guard: nothing imports tamara-voice yet ──────────────────────
// Any static import, export-from, dynamic import or require of the bare
// specifier or a subpath. Comments mentioning the name do not count.
const IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']tamara-voice(?:\/[^"']*)?["']/;

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name)) out.push(p);
  }
  return out;
}

function importers(root: string, dirs: string[]): string[] {
  const files = dirs.filter((d) => existsSync(path.join(root, d))).flatMap((d) => walk(path.join(root, d), []));
  // Root-level sources too (proxy.ts, auth.ts, next.config.ts…).
  for (const name of readdirSync(root)) {
    if (/\.(ts|tsx|js|mjs)$/.test(name)) files.push(path.join(root, name));
  }
  return files
    .filter((f) => IMPORT_RE.test(stripComments(readFileSync(f, "utf8"))))
    .map((f) => path.relative(root, f))
    .sort();
}

// Self-check of the matcher on strings.
for (const yes of [
  `import { x } from "tamara-voice";`,
  `import x from 'tamara-voice/catalogue';`,
  `export * from "tamara-voice/engine";`,
  `const m = await import("tamara-voice/public");`,
  `import "tamara-voice";`,
  `const m = require('tamara-voice');`,
]) {
  assert.ok(IMPORT_RE.test(stripComments(yes)), `matcher catches: ${yes}`);
}
for (const no of [
  `// import { x } from "tamara-voice";`,
  `/* from "tamara-voice" */`,
  `const name = "tamara-voice";`,
  `import x from "tamara-voices";`,
]) {
  assert.ok(!IMPORT_RE.test(stripComments(no)), `matcher ignores: ${no}`);
}

// The web's importers, EXPLICIT: a new importer must be added here consciously.
// #582 (the v2 reader): lib/voice/read.ts (the stored-voice reader) and
// lib/voice/engine.ts (the style / language applier), both server-side.
// #584 (the style switch): lib/voice/style-opened-policy.ts, type-only
// (OpenedStyles / StyleEngine / StyleKey from tamara-voice/ui-core/voice-style).
// #583 (the « Voix et style » read, unmounted): lib/voice/connector-voice-view.ts,
// server-side, importing exactly "tamara-voice", "tamara-voice/catalogue" and
// "tamara-voice/ui-core/voice-style".
const ALLOWED_IMPORTERS = ["lib/voice/connector-voice-view.ts", "lib/voice/engine.ts", "lib/voice/read.ts", "lib/voice/style-opened-policy.ts"];
const VIEW_SPECIFIERS = [
  ...stripComments(readFileSync(path.join(ROOT, "lib/voice/connector-voice-view.ts"), "utf8")).matchAll(
    /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'](tamara-voice(?:\/[^"']*)?)["']/g,
  ),
].map((m) => m[1]);
assert.deepEqual([...new Set(VIEW_SPECIFIERS)].sort(), ["tamara-voice", "tamara-voice/catalogue", "tamara-voice/ui-core/voice-style"], "the view imports exactly its entries");
const found = importers(ROOT, ["app", "lib", "components", "i18n"]);
assert.deepEqual(found, ALLOWED_IMPORTERS, "the web imports tamara-voice from exactly the listed files");
// A client component never imports a server entry (the root, /catalogue, /engine name engine voices).
const SERVER_ENTRY_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']tamara-voice(?:\/(?:catalogue|engine))?["']/;
for (const f of found) {
  const src = stripComments(readFileSync(path.join(ROOT, f), "utf8"));
  assert.ok(!/^\s*["']use client["']/.test(src), `${f}: a tamara-voice importer is never a client component`);
}
assert.ok(SERVER_ENTRY_RE.test(`import { x } from "tamara-voice/engine";`) && !SERVER_ENTRY_RE.test(`import { x } from "tamara-voice/public";`), "server-entry matcher");
// Tree-wide: no client component imports a server entry (ui-core / public stay allowed for them).
for (const d of ["app", "lib", "components"]) {
  for (const f of walk(path.join(ROOT, d), [])) {
    const src = stripComments(readFileSync(f, "utf8"));
    if (/^\s*["']use client["']/.test(src)) assert.ok(!SERVER_ENTRY_RE.test(src), `${path.relative(ROOT, f)}: a client component imports a tamara-voice server entry`);
  }
}

console.log("ALL TAMARA-VOICE DEPENDENCY TESTS PASSED");
