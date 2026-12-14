// Issue #670: the admin engine prices never reach a CUSTOMER chunk. The
// price is the server's `cost` field (admin endpoints), labelled by
// app/admin/engine-override/engine-ui.ts (engineCostLabel); the rate card
// (lib/finance/rates.ts) is server-side. A static proof on the REAL import
// graph (no build), the walker of voice-style-opened-graph.test.ts with
// type-only imports skipped (erased, never bundled) and dynamic imports
// followed (next/dynamic chunks are shipped too):
//   1. For every CUSTOMER app entry (pages, layouts… outside app/admin/ and
//      app/api/), its CLIENT graph (every "use client" module its graph
//      reaches, and everything those reach) contains neither the label
//      module, nor the admin dropdown (EngineChoiceRow), nor the rate card.
//      The walker does follow customer pages into admin-only chunks
//      (VoiceAdminFields, next/dynamic): proved below.
//   2. PRESENCE controls: an admin page's client graph DOES reach the label
//      module (app/admin/users/[userId] → EngineOverrideLine), and a planted
//      client edge to it from the customer-reachable admin chunk → RED.
// The built scans (scripts/check-tenant-bundle.mjs) get no new rule: proved here.
// Run with:  npx tsx scripts/tests/engine-prices-client-graph.test.ts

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
/** Drops type-only imports / re-exports (`import type …`, `export type … from`): erased, never bundled. */
const stripTypeOnly = (s: string) => s.replace(/^\s*(?:import|export)\s+type\b[^;]*?\bfrom\s*["'][^"']+["'];?/gm, "");
const source = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
const code = new Map(files.map((f) => [f, stripTypeOnly(stripComments(source.get(f)!))]));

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
function reach(entry: string, g: Map<string, string[]> = edges): Set<string> {
  const seen = new Set<string>([entry]);
  const stack = [entry];
  while (stack.length) {
    for (const n of g.get(stack.pop()!) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      stack.push(n);
    }
  }
  return seen;
}
const isClient = (f: string) => /^\s*(?:(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*)*["']use client["']/.test(source.get(f)!);

/** An entry's CLIENT graph: every "use client" module its graph reaches, and all they reach. */
function clientGraph(entry: string, g: Map<string, string[]> = edges): Set<string> {
  const out = new Set<string>();
  for (const c of reach(entry, g)) if (isClient(c)) for (const n of reach(c, g)) out.add(n);
  return out;
}

const RATES = path.join(ROOT, "lib/finance/rates.ts");
const LABELS = path.join(ROOT, "app/admin/engine-override/engine-ui.ts");
const DROPDOWN = path.join(ROOT, "app/admin/engine-override/EngineChoiceRow.tsx");
const ADMIN_CHUNK = path.join(ROOT, "components/bricks/voice/VoiceAdminFields.tsx");
for (const f of [RATES, LABELS, DROPDOWN, ADMIN_CHUNK]) assert.ok(known.has(f), `${rel(f)} exists`);

// The detectors themselves.
assert.equal(stripTypeOnly('import type { EngineCost } from "@/app/admin/engine-override/engine-ui";\nimport { x } from "./y";').includes("engine-ui"), false, "type-only import skipped");
assert.equal(stripTypeOnly('import { engineCostLabel } from "./engine-ui";').includes("engine-ui"), true, "value import kept");
assert.equal(stripTypeOnly('import { type EngineCost, engineCostLabel } from "./engine-ui";').includes("engine-ui"), true, "mixed import kept");
assert.ok(isClient(DROPDOWN) && !isClient(LABELS), "the client detector works");

const ENTRY = /^(page|layout|route|template|default|loading|error|global-error|not-found|forbidden|unauthorized|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(ts|tsx|js|jsx)$/;
const entries = files.filter((f) => rel(f).startsWith("app/") && ENTRY.test(path.basename(f)));
const isAdminEntry = (e: string) => rel(e).startsWith("app/admin/") || rel(e).startsWith("app/api/");
const customer = entries.filter((e) => !isAdminEntry(e) && !/\/route\.(ts|js)$/.test(e));
assert.ok(customer.length > 30, `customer entries found: ${customer.length}`);

// The walker really follows a customer page into an admin-only chunk (next/dynamic).
const chunkReachers = customer.filter((e) => clientGraph(e).has(ADMIN_CHUNK)).map(rel);
assert.ok(chunkReachers.some((e) => e.startsWith("app/[locale]/dashboard/")), "a tenant dashboard page's client graph holds the admin VoiceAdminFields chunk (dynamic import followed)");

// 1. No customer client graph reaches the label module, the dropdown, or the rate card.
for (const target of [LABELS, DROPDOWN, RATES]) {
  const offenders = customer.filter((e) => clientGraph(e).has(target)).map(rel);
  assert.deepEqual(offenders, [], `a customer page's client graph reaches ${rel(target)}`);
}
console.log(`  ✓ ${customer.length} customer entries: no client graph reaches engine-ui.ts, EngineChoiceRow.tsx or lib/finance/rates.ts (an admin chunk is in ${chunkReachers.length} of them: the walker follows)`);

// 2. Presence controls.
const adminUser = entries.filter((e) => rel(e).startsWith("app/admin/users/[userId]/") && clientGraph(e).has(LABELS)).map(rel);
assert.ok(adminUser.length > 0, "an admin page's client graph reaches the label module (EngineOverrideLine)");
const planted = new Map(edges);
planted.set(ADMIN_CHUNK, [...(edges.get(ADMIN_CHUNK) ?? []), LABELS]);
const plantedOffenders = customer.filter((e) => clientGraph(e, planted).has(LABELS));
assert.ok(plantedOffenders.length > 0, "RED: a planted value import of the label module in a customer-reachable chunk is caught");
console.log(`  ✓ presence: admin ${adminUser[0]} reaches engine-ui.ts client-side; a planted client import → ${plantedOffenders.length} customer entries RED`);

console.log("engine-prices-client-graph: all assertions passed");
