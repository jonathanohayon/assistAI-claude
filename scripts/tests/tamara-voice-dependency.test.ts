// Build-time proof: tamara-voice is installed from the v0.7.1 release asset
// (resolved over https, integrity pinned, no git or ssh), and the web imports
// it only from the files listed in ALLOWED_IMPORTERS below (a new importer
// is added there consciously). A client component imports it only when listed
// in CLIENT_IMPORTERS, and then the light, import-free "tamara-voice/ui-core"
// entry only (the mic state machine: no catalogue, no engine, no contract).
// Checks the installed package and the lock, never its runtime code.
// Run with:  npx tsx scripts/tests/tamara-voice-dependency.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const rootRequire = createRequire(path.join(ROOT, "package.json"));

const ASSET_URL =
  "https://github.com/jonathanohayon/tamara-voice/releases/download/v0.7.1/tamara-voice-0.7.1.tgz";

// ── The installed package ───────────────────────────────────────────────
const pkgPath = rootRequire.resolve("tamara-voice/package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
  name: string;
  version: string;
  type?: string;
  exports: Record<string, { import?: string } | string>;
};
assert.equal(pkg.name, "tamara-voice");
assert.equal(pkg.version, "0.7.1");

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
assert.equal(locked.version, "0.7.1");
assert.equal(locked.resolved, ASSET_URL);
// Grok's wider speeds: the v0.7.1 asset (75222 bytes), its sha512 as computed on the downloaded release asset.
assert.equal(locked.integrity, "sha512-YaXiEfBQQnFmPcEYO4XQRpkB4O8VJ6YnSWPpTgdEVfnS41Vf0AX3gT8Gbst77X/NfdlhxeeHbSKc3ZQqZ8ongQ==");
assert.equal(lock.packages["node_modules/tamara-voice/node_modules/zod"], undefined, "no nested zod copy");
assert.ok(!lockText.includes("git+ssh"), "no git+ssh anywhere in the lock");
assert.ok(!/"resolved":\s*"git\+/.test(lockText), "no git-resolved package in the lock");

// ── Source guard: only the listed files import tamara-voice ─────────────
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

// The web sources allowed to import tamara-voice, BY EXACT PATH, with the
// exact specifiers each imports. Any other importer, or a new specifier, fails.
const ALLOWED_IMPORTERS: Record<string, string[]> = {
  // #582 (the v2 reader): the style / language applier and the stored-voice reader, server-side.
  // Voice v2: + the root's STYLE_PRESET_STOPS / SPEED_STOP_TO_PACE (a preset's speed served as its stop).
  "lib/voice/engine.ts": ["tamara-voice", "tamara-voice/catalogue", "tamara-voice/engine"],
  // Voice v2 (4): the ONE language rule (languageRule, block B) in the prompt's language block, server-side.
  "lib/persona/languages.ts": ["tamara-voice/engine"],
  "lib/voice/read.ts": ["tamara-voice", "tamara-voice/engine"],
  // #764: reception writes the v2 voice (mergeVoiceV2 / voiceV1ToV2 / toVoiceV1), and the route writes call it.
  "lib/voice/reception-v2-write.ts": ["tamara-voice"],
  "lib/voice/route-writes.ts": ["tamara-voice"],
  // #584 (the style switch): type-only.
  "lib/voice/speed-kind.ts": ["tamara-voice/engine"],
  "lib/voice/style-opened-policy.ts": ["tamara-voice/ui-core/voice-style"],
  // The tones of a vox agent: the stored preset tone, read and written by the package's own parser.
  "lib/voice/tones.ts": ["tamara-voice"],
  // #583 the « Voix et style » read: the v2 reader, the engines' voice lists, ui-core.
  "lib/voice/connector-voice-view.ts": ["tamara-voice", "tamara-voice/catalogue", "tamara-voice/ui-core/voice-style"],
  // The « Voix et style » save: the shared tenant edit (dynamic imports) and the save's types.
  // #598: + catalogue's isCallStartLanguage (engineForEdit: a non-start language → "auto", the call's own rule).
  "lib/voice/voice-edit.ts": ["tamara-voice", "tamara-voice/catalogue", "tamara-voice/ui-core/voice-style"],
  "lib/voice/connector-voice-save.ts": ["tamara-voice", "tamara-voice/ui-core/voice-style"],
  // #581 (B3): the vox microphone test's adapter over the shared edit (lib/voice/voice-edit.ts): type-only.
  "lib/live-test/voice-test-profile.ts": ["tamara-voice/ui-core/voice-style"],
  // The reception live test's real time limit: the worker's own profile reader, server-side.
  "lib/live-test/max-seconds.ts": ["tamara-voice/engine"],
  // #765: the reception draft test checks the vox-shape draft with the package's own keys / stops (SPEED_STOP_TO_PACE…).
  "lib/live-test/reception-draft.ts": ["tamara-voice"],
  // OpenAI's default model = the supplier's latest offered one (offeredModels("openai")[0]), SERVER-ONLY.
  // #671: GPT-Live's languages + model id (the one web importer for them).
  "lib/gpt-live.ts": ["tamara-voice/catalogue"],
  "lib/openai-latest-model.ts": ["tamara-voice/catalogue"],
  // M3 (v0.4.3): the engine options and the served model's public name, SERVER-ONLY
  // (MODEL_DISPLAY / modelDisplay / offeredModels); the browser gets the computed fields, never the catalogue.
  "lib/voice/engine-choice.ts": ["tamara-voice/catalogue"],
  // B4: the vox test microphone's hook, the mic state machine (ui-core only; a client file, see CLIENT_IMPORTERS).
  // Its view (components/vox/MicTest.tsx) is deleted: the voice module's mic card replaced it (VP 16/12).
  "components/vox/use-mic-test.ts": ["tamara-voice/ui-core"],
  // #669: the home try card's voice row, the same machine (ui-core only; client files, see CLIENT_IMPORTERS).
  "components/vox/VoiceTry.tsx": ["tamara-voice/ui-core"],
  "components/vox/voice-try.ts": ["tamara-voice/ui-core"],
  // The « Voix et style » block's draft (browser code): the supplier-free slider entry (0.4.2) only.
  "components/vox/voice-style-draft.ts": ["tamara-voice/ui-core/scale"],
};

// The ONLY browser-side files allowed to import tamara-voice, BY EXACT PATH,
// each with its ONE entry BY NAME: the mic test (B4) and the home's voice try
// (#669) "tamara-voice/ui-core";
// the « Voix et style » draft "tamara-voice/ui-core/scale" (0.4.2's
// supplier-free slider rule). A listed file is checked as a client file even
// without "use client" (the draft is a plain module the block imports).
const CLIENT_ENTRIES: Record<string, string> = {
  "components/vox/use-mic-test.ts": "tamara-voice/ui-core",
  "components/vox/VoiceTry.tsx": "tamara-voice/ui-core",
  "components/vox/voice-try.ts": "tamara-voice/ui-core",
  "components/vox/voice-style-draft.ts": "tamara-voice/ui-core/scale",
};
const CLIENT_IMPORTERS = Object.keys(CLIENT_ENTRIES);
const CLIENT_ENTRY = "tamara-voice/ui-core";

const SPEC_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'](tamara-voice(?:\/[^"']*)?)["']/g;
function specifiersOf(source: string): string[] {
  const src = stripComments(source);
  return [...new Set([...src.matchAll(SPEC_RE)].map((m) => m[1]))].sort();
}
function specifiers(file: string): string[] {
  return specifiersOf(readFileSync(path.join(ROOT, file), "utf8"));
}

const found = importers(ROOT, ["app", "lib", "components", "i18n"]);
assert.deepEqual(found, Object.keys(ALLOWED_IMPORTERS).sort(), "only the allowed files import tamara-voice");
for (const f of found) {
  assert.deepEqual(specifiers(f), [...ALLOWED_IMPORTERS[f]].sort(), `${f}: imports exactly its allowed entries`);
}
// A client component never imports a server entry (the root, /catalogue, /engine name engine voices).
const SERVER_ENTRY_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']tamara-voice(?:\/(?:catalogue|engine))?["']/;
/** A client file's problems with tamara-voice: unlisted, or any specifier other than its ONE
 *  entry BY NAME (never the root, never "/ui-core/voice-style"). */
function clientOffenders(f: string, source: string): string[] {
  const listed = Object.prototype.hasOwnProperty.call(CLIENT_ENTRIES, f);
  if (!listed && !/^\s*["']use client["']/.test(stripComments(source))) return [];
  const specs = specifiersOf(source);
  if (!specs.length) return [];
  const out: string[] = [];
  if (!listed) out.push(`${f}: a tamara-voice importer is never a client component (unless listed in CLIENT_IMPORTERS)`);
  const entry = listed ? CLIENT_ENTRIES[f] : CLIENT_ENTRY;
  for (const s of specs) if (s !== entry) out.push(`${f}: a client importer imports ${entry} only, not ${s}`);
  return out;
}
for (const f of found) assert.deepEqual(clientOffenders(f, readFileSync(path.join(ROOT, f), "utf8")), [], `${f}: client import rule`);
for (const f of CLIENT_IMPORTERS) assert.deepEqual(specifiers(f), [CLIENT_ENTRIES[f]], `${f}: imports exactly ${CLIENT_ENTRIES[f]}`);
// The light entry stays import-free (what makes it safe in a client bundle).
{
  const uiCore = readFileSync(path.join(path.dirname(pkgPath), (pkg.exports["./ui-core"] as { import: string }).import), "utf8");
  for (const m of stripComments(uiCore).matchAll(/\bfrom\s*["']([^"']+)["']/g)) assert.ok(m[1].startsWith("./"), `ui-core re-exports its own files only (${m[1]})`);
}
// Mutants on the REAL mic hook source (components/vox/use-mic-test.ts, the remaining ui-core client importer of
// the mic test; re-homed from the deleted MicTest.tsx): importing "tamara-voice/ui-core/voice-style" or the
// root "tamara-voice" fails; the same import from an unlisted client file fails.
{
  const MIC = "components/vox/use-mic-test.ts";
  const mic = readFileSync(path.join(ROOT, MIC), "utf8");
  assert.deepEqual(clientOffenders(MIC, mic), [], "the real mic hook passes");
  const withImport = (spec: string) => mic.replace(/^(import [^\n]*\n)/m, `$1import { x } from "${spec}";\n`);
  assert.ok(withImport("tamara-voice/ui-core/voice-style").includes('"tamara-voice/ui-core/voice-style"'), "the mutant source holds the import");
  assert.deepEqual(clientOffenders(MIC, withImport("tamara-voice/ui-core/voice-style")), [`${MIC}: a client importer imports ${CLIENT_ENTRY} only, not tamara-voice/ui-core/voice-style`], "mutant: the mic hook importing tamara-voice/ui-core/voice-style fails");
  assert.deepEqual(clientOffenders(MIC, withImport("tamara-voice")), [`${MIC}: a client importer imports ${CLIENT_ENTRY} only, not tamara-voice`], "mutant: the mic hook importing the root fails");
  assert.equal(clientOffenders("components/vox/VoiceStyleBlock.tsx", mic).length, 1, "mutant: an unlisted client importer fails");
}
// Mutants on the REAL draft source: importing "tamara-voice/ui-core/voice-style" (the engine-naming
// entry) or "tamara-voice/ui-core" instead of "tamara-voice/ui-core/scale" fails.
{
  const DRAFT = "components/vox/voice-style-draft.ts";
  const draft = readFileSync(path.join(ROOT, DRAFT), "utf8");
  assert.deepEqual(clientOffenders(DRAFT, draft), [], "the real draft passes");
  const swapped = (spec: string) => draft.replace('from "tamara-voice/ui-core/scale"', `from "${spec}"`);
  assert.ok(swapped("tamara-voice/ui-core/voice-style").includes('"tamara-voice/ui-core/voice-style"'), "the mutant source holds the import");
  assert.deepEqual(clientOffenders(DRAFT, swapped("tamara-voice/ui-core/voice-style")), [`${DRAFT}: a client importer imports tamara-voice/ui-core/scale only, not tamara-voice/ui-core/voice-style`], "mutant: the draft importing tamara-voice/ui-core/voice-style fails");
  assert.deepEqual(clientOffenders(DRAFT, swapped("tamara-voice/ui-core")), [`${DRAFT}: a client importer imports tamara-voice/ui-core/scale only, not tamara-voice/ui-core`], "mutant: the draft importing tamara-voice/ui-core fails");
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
