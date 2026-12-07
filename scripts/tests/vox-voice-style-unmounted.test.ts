// The « Voix et style » block and the microphone test stay UNMOUNTED until
// saving works: until the mount PR (VP decision A, 07/12). The mount PR
// updates this guard.
// Walks the import graph from every file under app/ (relative and "@/"
// specifiers, transitively): nothing reachable is, or imports,
// components/vox/MicTest, components/vox/use-mic-test, a VoiceStyleBlock or
// a StyleScale component, nor the server read lib/voice/connector-voice-view.
// ONE exception (the save PR): the « Voix et style » API routes
// (GET / PATCH /api/vox/connectors/[id]/voice and its admin twin) serve that
// read; they are the only roots allowed to reach it, and they reach no UI piece.
// Run with:  npx tsx scripts/tests/vox-voice-style-unmounted.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const EXT = [".ts", ".tsx", ".js", ".jsx", ".mjs"];

// A specifier (or a file path) naming one of the unmounted pieces.
const UNMOUNTED = /(?:^|\/)(?:MicTest|use-mic-test|VoiceStyleBlock|StyleScale)(?:\.[a-z]+)?$|(?:^|\/)lib\/voice\/connector-voice-view(?:\.ts)?$/;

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

// Self-check of the matcher.
for (const yes of ["@/components/vox/MicTest", "./MicTest", "@/components/vox/use-mic-test", "../vox/VoiceStyleBlock", "@/components/vox/StyleScale.tsx", "@/lib/voice/connector-voice-view"]) {
  assert.ok(UNMOUNTED.test(yes), `matcher catches ${yes}`);
}
for (const no of ["@/components/vox/MicTestNote", "@/components/vox/AgentTester", "@/lib/voice/connector-voice-viewer"]) {
  assert.ok(!UNMOUNTED.test(no), `matcher ignores ${no}`);
}

// The voice API routes: they serve the server read, never a UI piece.
const VOICE_ROUTES = ["app/api/vox/connectors/[id]/voice/route.ts", "app/api/admin/users/[userId]/connectors/[id]/voice/route.ts"];
const SERVER_READ = /(?:^|\/)lib\/voice\/connector-voice-view(?:\.ts)?$/;

function reach(roots: string[]): { seen: Set<string>; offenders: string[] } {
  const seen = new Set<string>();
  const offenders: string[] = [];
  const queue = [...roots];
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const rel = path.relative(ROOT, f);
    if (UNMOUNTED.test(rel.replace(/\\/g, "/"))) offenders.push(`${rel} is reachable from app/`);
    for (const spec of specsOf(f)) {
      if (UNMOUNTED.test(spec)) offenders.push(`${rel} imports ${spec}`);
      const r = resolveSpec(spec, f);
      if (r && !seen.has(r)) queue.push(r);
    }
  }
  return { seen, offenders };
}

const all = walk(path.join(ROOT, "app"), []);
const roots = all.filter((f) => !VOICE_ROUTES.includes(path.relative(ROOT, f).replace(/\\/g, "/")));
assert.ok(roots.length > 50, "app/ sources found");
assert.equal(all.length - roots.length, VOICE_ROUTES.length, "both voice routes exist");
const { seen, offenders } = reach(roots);
assert.ok(seen.size > roots.length, "the walk followed imports beyond app/");
assert.deepEqual(offenders, [], "the « Voix et style » block and MicTest stay unmounted (until the mount PR, VP decision A, 07/12)");
// From the voice routes: the server read only, never a UI piece.
for (const route of VOICE_ROUTES) {
  const r = reach([path.join(ROOT, route)]);
  assert.ok(r.offenders.length > 0, `${route} serves the server read`);
  assert.deepEqual(r.offenders.filter((o) => !SERVER_READ.test(o.split(" ").pop()!) && !/connector-voice-view\.ts is reachable/.test(o)), [], `${route}: no UI piece`);
}

console.log(`ALL VOX-VOICE-STYLE-UNMOUNTED TESTS PASSED (${seen.size} files reachable from app/)`);
