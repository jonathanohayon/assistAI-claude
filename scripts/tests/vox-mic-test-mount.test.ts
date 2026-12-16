// The microphone test's MOUNT (renamed from vox-mic-test-unmounted: B4 mounts
// it into « Voix et style » on the agent page, behind VOX_MIC_TEST=on).
// Walks the import graph from every file under app/ (relative and "@/"
// specifiers, static and dynamic, transitively):
//   - the mic's files (use-mic-test, mic-transport, mic-room, mic-room-core; the
//     view MicTest is deleted, its matcher kept) are reachable from app/ ONLY through the voice module's vox
//     test adapter (components/voice-module-adapters/vox-test.ts; VP 16/12: the
//     mic card lives in the ONE voice module), vox-test is imported ONLY by
//     VoxVoiceSection, and VoxVoiceSection ONLY by the agent page's renderer
//     (app/vox-site/[locale]/compte/render.tsx), which the agent page reaches;
//   - #669: the home try card's voice row (VoiceTry + voice-try) is the
//     second mount, imported only by the try card (AgentTester);
//   - the adapter's state (voice-module-adapters/vox.ts) imports no mic file;
//   - the « Voix et style » API routes (GET / PATCH /api/vox/connectors/[id]/voice
//     and its admin twin) reach the server read and NO UI piece;
//   - #581's mic server routes (the mint, the call config, session-config) run
//     the shared voice edit and MAY reach the server read, and reach NO UI piece;
//   - the switch: the renderer reads VOX_MIC_TEST through the mic route's own
//     reader (lib/live-test/voice-test.ts voxMicTestEnabled: ONE source, a
//     server boolean, no NEXT_PUBLIC); no other file reads it; the RENDER tests (switch off → no mic
//     markup and the short hint; on → the panel and the full hint; an admin
//     session → no mic) live with the page's fixtures in
//     vox-voice-style-block.test.ts ("the agent page: the mic …").
//   - each rule fails on a mutant.
// Run with:  npx tsx scripts/tests/vox-mic-test-mount.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { voxMicTestEnabled } from "../../lib/live-test/voice-test";

const ROOT = path.resolve(__dirname, "..", "..");
const EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

// A specifier (or a file path) naming a mic file.
const MIC = /(?:^|\/)(?:MicTest|use-mic-test|mic-transport|mic-room|mic-room-core)(?:\.[a-z]+)?$/;
const WITH_MIC = "components/voice-module-adapters/vox-test.ts";
const SECTION = "components/voice-module-adapters/VoxVoiceSection.tsx";
const RENDERER = "app/vox-site/[locale]/compte/render.tsx";
// #669: the home try card's voice row is the mic's SECOND mount: VoiceTry (+ its client logic
// voice-try) may import the mic files; VoiceTry is imported ONLY by the try card (AgentTester),
// voice-try only by VoiceTry and the card; the card renders the row only with the page's
// server-read `voiceTry` (vox-claims C7).
const VOICE_TRY = "components/vox/VoiceTry.tsx";
const VOICE_TRY_CORE = "components/vox/voice-try.ts";
const TRY_CARD = "components/vox/AgentTester.tsx";

const SPEC_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g;
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (EXT.includes(path.extname(name))) out.push(p);
  }
  return out;
}

function resolveFile(base: string): string | null {
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const e of EXT) if (existsSync(base + e)) return base + e;
  for (const e of EXT) if (existsSync(path.join(base, "index" + e))) return path.join(base, "index" + e);
  return null;
}

function resolveSpec(spec: string, from: string): string | null {
  if (spec.startsWith("@/")) return resolveFile(path.join(ROOT, spec.slice(2)));
  if (spec.startsWith(".")) return resolveFile(path.resolve(path.dirname(from), spec));
  return null;
}

const rel = (f: string) => path.relative(ROOT, f).replace(/\\/g, "/");
const specsOf = (file: string, src = readFileSync(file, "utf8")) => [...stripComments(src).matchAll(SPEC_RE)].map((m) => m[1]);

/** Every file reachable from `roots`, and every edge (importer → imported) of the walk. */
function reach(roots: string[], read: (f: string) => string = (f) => readFileSync(f, "utf8")): { seen: Set<string>; edges: [string, string][] } {
  const seen = new Set<string>();
  const edges: [string, string][] = [];
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const spec of specsOf(f, read(f))) {
      const r = resolveSpec(spec, f);
      if (!r) continue;
      edges.push([rel(f), rel(r)]);
      if (!seen.has(r)) queue.push(r);
    }
  }
  return { seen, edges };
}

/** The offenders: a mic file imported by anything but the mic's own files or
 *  vox-test; vox-test imported by anything but VoxVoiceSection; VoxVoiceSection by anything but the renderer. */
function offenders(edges: [string, string][]): string[] {
  const out: string[] = [];
  for (const [from, to] of edges) {
    if (MIC.test(to) && !MIC.test(from) && from !== WITH_MIC && from !== VOICE_TRY && from !== VOICE_TRY_CORE) out.push(`${from} imports ${to}`);
    if (to === WITH_MIC && from !== SECTION) out.push(`${from} imports ${to}`);
    if (to === SECTION && from !== RENDERER) out.push(`${from} imports ${to}`);
    if (to === VOICE_TRY && from !== TRY_CARD) out.push(`${from} imports ${to}`);
    if (to === VOICE_TRY_CORE && from !== VOICE_TRY && from !== TRY_CARD) out.push(`${from} imports ${to}`);
  }
  return [...new Set(out)].sort();
}

// Self-check of the matcher (MicTest.tsx is deleted; a re-added one would still be a mic file).
for (const yes of ["@/components/vox/MicTest", "./MicTest", "./use-mic-test", "./mic-transport", "./mic-room", "components/vox/mic-room-core.ts"]) {
  assert.ok(MIC.test(yes), `matcher catches ${yes}`);
}
for (const no of ["@/components/vox/MicTestNote", "@/components/vox/AgentTester", "@/components/vox/VoiceStyleBlock", "@/lib/voice/connector-voice-view", "./mic-switch"]) {
  assert.ok(!MIC.test(no), `matcher ignores ${no}`);
}

const roots = walk(path.join(ROOT, "app"), []);
assert.ok(roots.length > 50, "app/ sources found");
const all = reach(roots);
assert.ok(all.seen.size > roots.length, "the walk followed imports beyond app/");
assert.deepEqual(offenders(all.edges), [], "the mic is reachable from app/ only through vox-test ← VoxVoiceSection ← the agent page's renderer");

// The agent page reaches the section, the mount and the mic; the adapter's state imports no mic file.
const agentPage = path.join(ROOT, "app", "vox-site", "[locale]", "compte", "agents", "[id]", "page.tsx");
const fromAgent = new Set([...reach([agentPage]).seen].map(rel));
for (const f of [SECTION, "lib/voice/connector-voice-view.ts", WITH_MIC, "components/vox/mic-transport.ts", "components/vox/mic-room.ts"]) {
  assert.ok(fromAgent.has(f), `the agent page reaches ${f}`);
}
assert.deepEqual(specsOf(path.join(ROOT, "components/voice-module-adapters/vox.ts")).filter((s) => MIC.test(s) || /vox-test/.test(s)), [], "the adapter's state imports no mic file");
// The mic reaches the room SDK only through the dynamic import in mic-transport.
const transportSrc = stripComments(readFileSync(path.join(ROOT, "components/vox/mic-transport.ts"), "utf8"));
assert.ok(/\bimport\(\s*["']\.\/mic-room["']\s*\)/.test(transportSrc), "mic-transport loads ./mic-room with a dynamic import()");
assert.ok(!/^\s*import\s[^;]*["']\.\/mic-room["']/m.test(transportSrc), "no static import of ./mic-room");
for (const f of ["components/vox/use-mic-test.ts", "components/vox/mic-transport.ts", "components/vox/mic-room-core.ts", WITH_MIC]) {
  assert.ok(!/livekit/i.test(stripComments(readFileSync(path.join(ROOT, f), "utf8"))), `${f}: no SDK import (only mic-room binds it)`);
}

// Mutants: another page importing the mic, the block importing it, a second
// importer of the mount: each is an offender.
const page = path.join(ROOT, "app", "vox-site", "[locale]", "compte", "page.tsx");
assert.deepEqual(offenders([[rel(page), "components/vox/use-mic-test.ts"]]), ["app/vox-site/[locale]/compte/page.tsx imports components/vox/use-mic-test.ts"], "mutant: another page importing the mic hook");
assert.deepEqual(offenders([["components/voice-module-adapters/vox.ts", "components/vox/use-mic-test.ts"]]).length, 1, "mutant: the adapter's state importing the mic");
assert.deepEqual(offenders([["components/vox/AgentEditor.tsx", WITH_MIC]]).length, 1, "mutant: a second importer of the mount");
assert.deepEqual(offenders([["components/vox/AgentEditor.tsx", SECTION]]).length, 1, "mutant: a second importer of the section");
assert.deepEqual(offenders([[WITH_MIC, "components/vox/mic-transport.ts"], [SECTION, WITH_MIC], [RENDERER, SECTION], ["components/vox/mic-transport.ts", "components/vox/mic-room.ts"]]), [], "the allowed edges");
// #669 mutants: the voice row's files imported anywhere but the try card; the allowed edges pass.
assert.deepEqual(offenders([[TRY_CARD, VOICE_TRY], [VOICE_TRY, VOICE_TRY_CORE], [VOICE_TRY, "components/vox/use-mic-test.ts"], [VOICE_TRY_CORE, "components/vox/mic-room.ts"]]), [], "the voice row's allowed edges");
assert.deepEqual(offenders([["app/vox-site/[locale]/page.tsx", VOICE_TRY]]).length, 1, "mutant: a page importing the voice row directly");
assert.deepEqual(offenders([["components/vox/Hero.tsx", VOICE_TRY_CORE]]).length, 1, "mutant: another file importing the voice row's logic");
// The voice row reaches the room SDK only through the dynamic import, like mic-transport.
{
  const core = stripComments(readFileSync(path.join(ROOT, VOICE_TRY_CORE), "utf8"));
  assert.ok(/\bimport\(\s*["']\.\/mic-room["']\s*\)/.test(core), "voice-try loads ./mic-room with a dynamic import()");
  assert.ok(!/^\s*import\s[^;]*["']\.\/mic-room["']/m.test(core), "voice-try: no static import of ./mic-room");
  for (const f of [VOICE_TRY, VOICE_TRY_CORE]) assert.ok(!/livekit/i.test(stripComments(readFileSync(path.join(ROOT, f), "utf8"))), `${f}: no SDK import`);
}

// The switch: a server boolean, "on" in any case; unset / anything else = off.
assert.equal(voxMicTestEnabled({}), false);
assert.equal(voxMicTestEnabled({ VOX_MIC_TEST: "" }), false);
assert.equal(voxMicTestEnabled({ VOX_MIC_TEST: "off" }), false);
assert.equal(voxMicTestEnabled({ VOX_MIC_TEST: "1" }), false);
assert.equal(voxMicTestEnabled({ VOX_MIC_TEST: "on" }), true);
assert.equal(voxMicTestEnabled({ VOX_MIC_TEST: " ON " }), true);
const rendererSrc = stripComments(readFileSync(path.join(ROOT, RENDERER), "utf8"));
assert.ok(/voxMicTestEnabled\(deps\.env\)/.test(rendererSrc), "the renderer reads the switch from its injected env, through the route's reader");
// ONE source: no other file under app/ lib/ components/ reads VOX_MIC_TEST (comments aside).
{
  const readers = ["app", "lib", "components"].flatMap((d) => walk(path.join(ROOT, d), [])).filter((f) => /\bVOX_MIC_TEST\b/.test(stripComments(readFileSync(f, "utf8")))).map(rel);
  assert.deepEqual(readers, ["lib/live-test/voice-test.ts"], "one reader of VOX_MIC_TEST");
}
for (const f of [...fromAgent].filter((f) => /^(?:components|app|lib)\//.test(f))) {
  assert.ok(!/NEXT_PUBLIC_VOX_MIC/.test(readFileSync(path.join(ROOT, f), "utf8")), `${f}: no NEXT_PUBLIC mic switch`);
}

// The voice API routes: the server read, never a UI piece (the block, a scale, the mic).
const VOICE_ROUTES = ["app/api/vox/connectors/[id]/voice/route.ts", "app/api/admin/users/[userId]/connectors/[id]/voice/route.ts"];
const UI_PIECE = /(?:^|\/)(?:MicTest|use-mic-test|mic-transport|mic-room|VoxVoiceSection|vox-test|VoiceModule)(?:\.[a-z]+)?$/;
for (const route of VOICE_ROUTES) {
  const file = path.join(ROOT, route);
  assert.ok(existsSync(file), `${route} exists`);
  const rels = [...reach([file]).seen].map(rel);
  assert.ok(rels.includes("lib/voice/connector-voice-view.ts"), `${route} serves the server read`);
  assert.deepEqual(rels.filter((r) => UI_PIECE.test(r)), [], `${route}: no UI piece`);
}
assert.ok(UI_PIECE.test(SECTION) && !UI_PIECE.test("lib/voice/connector-voice-view.ts"), "UI matcher self-check");

// #581: the mic mint + session-config run the save's core (lib/voice/voice-edit.ts
// with the save's inputs, lib/live-test/voice-test-edit-deps.ts), so these server
// routes are ALLOWED to reach the server read, and still reach NO UI piece.
const MIC_SERVER_ROUTES = [
  "app/api/vox/mic-session/route.ts", // the mic mint
  "app/api/agent/config/route.ts", // the call config (voiceTest override)
  "app/api/agent/session-config/route.ts", // the same handler (origin=web)
];
for (const route of MIC_SERVER_ROUTES) {
  const file = path.join(ROOT, route);
  assert.ok(existsSync(file), `${route} exists`);
  const rels = [...reach([file]).seen].map((f) => path.relative(ROOT, f).replace(/\\/g, "/"));
  assert.ok(rels.includes("lib/voice/voice-edit.ts"), `${route} runs the shared voice edit`);
  assert.ok(rels.includes("lib/voice/connector-voice-view.ts"), `${route} reaches the server read (allowed)`);
  assert.deepEqual(rels.filter((r) => UI_PIECE.test(r)), [], `${route}: no UI piece`);
}

console.log(`ALL VOX-MIC-TEST-MOUNT TESTS PASSED (${all.seen.size} files reachable from app/)`);
