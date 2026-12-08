// The microphone test stays UNMOUNTED; the « Voix et style » block is MOUNTED
// on the agent page (the mount PR; VP decision A, 07/12: the mic lands after
// the block and mounts itself into it later).
// Walks the import graph from every file under app/ (relative and "@/"
// specifiers, transitively):
//   - nothing reachable is, or imports, components/vox/MicTest or
//     components/vox/use-mic-test;
//   - the agent page DOES reach components/vox/VoiceStyleBlock and the server
//     read lib/voice/connector-voice-view (the block is allowed there);
//   - the « Voix et style » API routes (GET / PATCH /api/vox/connectors/[id]/voice
//     and its admin twin) reach the server read and NO UI piece.
// Run with:  npx tsx scripts/tests/vox-mic-test-unmounted.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

// A specifier (or a file path) naming the microphone test.
const UNMOUNTED = /(?:^|\/)(?:MicTest|use-mic-test)(?:\.[a-z]+)?$/;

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

const specsOf = (file: string) => [...stripComments(readFileSync(file, "utf8")).matchAll(SPEC_RE)].map((m) => m[1]);

/** Every file reachable from `roots`, with the offenders (the mic reachable or imported). */
function reach(roots: string[]): { seen: Set<string>; offenders: string[] } {
  const seen = new Set<string>();
  const offenders: string[] = [];
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const rel = path.relative(ROOT, f).replace(/\\/g, "/");
    if (UNMOUNTED.test(rel)) offenders.push(`${rel} is reachable from app/`);
    for (const spec of specsOf(f)) {
      if (UNMOUNTED.test(spec)) offenders.push(`${rel} imports ${spec}`);
      const r = resolveSpec(spec, f);
      if (r && !seen.has(r)) queue.push(r);
    }
  }
  return { seen, offenders };
}

// Self-check of the matcher.
for (const yes of ["@/components/vox/MicTest", "./MicTest", "@/components/vox/use-mic-test", "components/vox/MicTest.tsx"]) {
  assert.ok(UNMOUNTED.test(yes), `matcher catches ${yes}`);
}
for (const no of ["@/components/vox/MicTestNote", "@/components/vox/AgentTester", "@/components/vox/VoiceStyleBlock", "@/lib/voice/connector-voice-view"]) {
  assert.ok(!UNMOUNTED.test(no), `matcher ignores ${no}`);
}

const roots = walk(path.join(ROOT, "app"), []);
assert.ok(roots.length > 50, "app/ sources found");
const all = reach(roots);
assert.ok(all.seen.size > roots.length, "the walk followed imports beyond app/");
assert.deepEqual(all.offenders, [], "the microphone test stays unmounted (it mounts itself into the block later)");

// The block and its server read ARE allowed, and the agent page reaches them.
const agentPage = path.join(ROOT, "app", "vox-site", "[locale]", "compte", "agents", "[id]", "page.tsx");
const fromAgent = reach([agentPage]).seen;
const rels = new Set([...fromAgent].map((f) => path.relative(ROOT, f).replace(/\\/g, "/")));
assert.ok(rels.has("components/vox/VoiceStyleBlock.tsx"), "the agent page mounts the « Voix et style » block");
assert.ok(rels.has("lib/voice/connector-voice-view.ts"), "the agent page reads the voice view");

// Mutant: a page importing the mic is caught.
const tmpOffenders: string[] = [];
for (const spec of specsOf(agentPage).concat(["@/components/vox/MicTest"])) if (UNMOUNTED.test(spec)) tmpOffenders.push(spec);
assert.deepEqual(tmpOffenders, ["@/components/vox/MicTest"], "mutant: an app/ import of MicTest is an offender");

// The voice API routes: the server read, never a UI piece (the block, a scale, the mic).
const VOICE_ROUTES = ["app/api/vox/connectors/[id]/voice/route.ts", "app/api/admin/users/[userId]/connectors/[id]/voice/route.ts"];
const UI_PIECE = /(?:^|\/)(?:MicTest|use-mic-test|VoiceStyleBlock|StyleScale)(?:\.[a-z]+)?$/;
for (const route of VOICE_ROUTES) {
  const file = path.join(ROOT, route);
  assert.ok(existsSync(file), `${route} exists`);
  const rels = [...reach([file]).seen].map((f) => path.relative(ROOT, f).replace(/\\/g, "/"));
  assert.ok(rels.includes("lib/voice/connector-voice-view.ts"), `${route} serves the server read`);
  assert.deepEqual(rels.filter((r) => UI_PIECE.test(r)), [], `${route}: no UI piece`);
}
assert.ok(UI_PIECE.test("components/vox/VoiceStyleBlock.tsx") && !UI_PIECE.test("lib/voice/connector-voice-view.ts"), "UI matcher self-check");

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

console.log(`ALL VOX-MIC-TEST-UNMOUNTED TESTS PASSED (${all.seen.size} files reachable from app/)`);
