// The style switch's last flips (with the admin's e-mail) stay on the ADMIN
// side: a static proof on the REAL import graph (no build). Every source file
// under app/, lib/, components/, i18n/ and the root is parsed for its imports
// (static, dynamic, require, re-exports; "@/…" and relative resolved), then:
//   1. the only app entries (pages, layouts, routes… and the root proxy) whose
//      graph reaches lib/admin/style-opened-last-flips.ts are under app/admin/
//      or app/api/admin/ — no tenant page loader, tenant route or public page
//      can call getStyleOpenedLastFlips — and app/admin/page.tsx is one of
//      them (the walker really resolves);
//   2. no "use client" module reaches it, nor lib/voice/style-opened.ts (the
//      server module holding the event name and the database): the flip
//      event and the last-flip query can't be bundled for a browser;
//   3. the event name literal lives in ONE file (lib/voice/style-opened.ts)
//      and the event is read in ONE file (lib/admin/style-opened-last-flips.ts).
// The BUILT-bundle proof is scripts/check-tenant-bundle.mjs on a production
// build (its matcher now flags the style switch's names and admin copy:
// scripts/tenant-bundle-match.mjs ADMIN_ONLY_MARKERS).
// Run with:  npx tsx scripts/tests/voice-style-opened-graph.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");
const SRC = /\.(ts|tsx|js|jsx|mjs)$/;

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (SRC.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}
const files = ["app", "lib", "components", "i18n"].filter((d) => existsSync(path.join(ROOT, d))).flatMap((d) => walk(path.join(ROOT, d), []));
for (const name of readdirSync(ROOT)) if (SRC.test(name)) files.push(path.join(ROOT, name));
const known = new Set(files);

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const source = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
const code = new Map(files.map((f) => [f, stripComments(source.get(f)!)]));

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g;
function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null; // a package
  for (const c of [base, ...[".ts", ".tsx", ".js", ".jsx", ".mjs"].map((e) => base + e), ...["index.ts", "index.tsx", "index.js"].map((i) => path.join(base, i))]) {
    if (known.has(c)) return c;
  }
  return null;
}
const edges = new Map<string, string[]>();
for (const f of files) {
  const out: string[] = [];
  for (const m of code.get(f)!.matchAll(IMPORT_RE)) {
    const r = resolve(f, m[1]!);
    if (r) out.push(r);
  }
  edges.set(f, out);
}
function reach(entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  while (stack.length) {
    for (const n of edges.get(stack.pop()!) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return seen;
}

const LAST_FLIPS = path.join(ROOT, "lib/admin/style-opened-last-flips.ts");
const SERVER = path.join(ROOT, "lib/voice/style-opened.ts");
assert.ok(known.has(LAST_FLIPS) && known.has(SERVER));

// Next's file conventions under app/, + the root proxy / middleware.
const ENTRY = /^(page|layout|route|template|default|loading|error|global-error|not-found|forbidden|unauthorized|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(ts|tsx|js|jsx)$/;
const entries = files.filter((f) => (rel(f).startsWith("app/") && ENTRY.test(path.basename(f))) || /^(proxy|middleware|instrumentation)\.ts$/.test(rel(f)));
assert.ok(entries.length > 50, `entries found: ${entries.length}`);

// The walker resolves: a tenant page reaches the database module.
const db = path.join(ROOT, "lib/db/index.ts");
assert.ok(entries.some((e) => rel(e).startsWith("app/[locale]/dashboard/") && reach(e).has(db)), "the walker follows tenant pages down to lib/db");

// 1. Only admin entries reach the last flips.
const reaching = entries.filter((e) => reach(e).has(LAST_FLIPS)).map(rel).sort();
assert.ok(reaching.includes("app/admin/page.tsx"), "the admin page reaches it");
const outside = reaching.filter((e) => !e.startsWith("app/admin/") && !e.startsWith("app/api/admin/"));
assert.deepEqual(outside, [], "no tenant / public entry reaches getStyleOpenedLastFlips");
console.log(`ok: ${entries.length} app entries walked; only admin ones reach lib/admin/style-opened-last-flips.ts (${reaching.join(", ")})`);

// Its direct importers: the admin page only.
const importers = files.filter((f) => (edges.get(f) ?? []).includes(LAST_FLIPS)).map(rel).sort();
assert.deepEqual(importers, ["app/admin/page.tsx"]);

// 2. No client module reaches the server side of the switch.
const isClient = (f: string) => /^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(source.get(f)!);
const clients = files.filter(isClient);
assert.ok(clients.some((f) => rel(f) === "app/admin/voice-style-opened-form.tsx"), "the form is a client module (detector works)");
for (const c of clients) {
  const r = reach(c);
  assert.ok(!r.has(LAST_FLIPS), `client module ${rel(c)} reaches the last flips`);
  assert.ok(!r.has(SERVER), `client module ${rel(c)} reaches lib/voice/style-opened.ts`);
}
console.log(`ok: none of ${clients.length} "use client" modules reaches the last flips or the server module`);

// 3. The event name in one file; the event read in one file.
const literal = files.filter((f) => code.get(f)!.includes("voice_style_opened_changed")).map(rel);
assert.deepEqual(literal, ["lib/voice/style-opened.ts"]);
const readers = files.filter((f) => /\bSTYLE_OPENED_EVENT\b/.test(code.get(f)!)).map(rel).sort();
assert.deepEqual(readers, ["lib/admin/style-opened-last-flips.ts", "lib/voice/style-opened.ts"]);
console.log("ok: the event name lives in lib/voice/style-opened.ts; it is read only by lib/admin/style-opened-last-flips.ts");
