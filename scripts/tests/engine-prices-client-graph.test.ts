// Issue #670: the rate card (lib/finance/rates.ts: our cost per minute) never
// reaches a CUSTOMER chunk. A static proof on the REAL import graph (no
// build), the walker of voice-style-opened-graph.test.ts with type-only
// imports skipped (erased, never bundled) and dynamic imports followed
// (next/dynamic chunks are shipped too):
//   1. For every CUSTOMER app entry (pages, layouts, routes… outside
//      app/admin/ and app/api/), its CLIENT graph (every "use client" module
//      its graph reaches, and everything those reach) does not contain
//      lib/finance/rates.ts. The admin picker's chunk (VoiceAdminFields,
//      loaded in the tenant dashboard for admins) is in that graph: it gets
//      the prices from GET /api/admin/engine-prices, never the module.
//   2. PRESENCE controls: an admin page's client graph DOES reach it
//      (app/admin/users/[userId] → EngineOverrideLine), the price route's
//      server graph does, and a planted client edge to it → RED.
// The built scans (scripts/check-tenant-bundle.mjs) get no new rule: the
// module is out of every customer client graph, proved here.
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
const PICKER = path.join(ROOT, "components/bricks/voice/VoiceAdminFields.tsx");
const PRICE_LABEL = path.join(ROOT, "components/bricks/voice/engine-price.ts");
const ROUTE = path.join(ROOT, "app/api/admin/engine-prices/route.ts");
for (const f of [RATES, PICKER, PRICE_LABEL, ROUTE]) assert.ok(known.has(f), `${rel(f)} exists`);

// The detectors themselves.
assert.equal(stripTypeOnly('import type { EnginePrice } from "@/lib/finance/rates";\nimport { x } from "./y";').includes("finance/rates"), false, "type-only import skipped");
assert.equal(stripTypeOnly('import { DEFAULT_COST_RATES } from "@/lib/finance/rates";').includes("finance/rates"), true, "value import kept");
assert.equal(stripTypeOnly('import { type CostRates, normalizeCostRates } from "@/lib/finance/rates";').includes("finance/rates"), true, "mixed import kept");
assert.ok(isClient(PICKER) && !isClient(RATES), "the client detector works");

const ENTRY = /^(page|layout|route|template|default|loading|error|global-error|not-found|forbidden|unauthorized|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(ts|tsx|js|jsx)$/;
const entries = files.filter((f) => rel(f).startsWith("app/") && ENTRY.test(path.basename(f)));
const isAdminEntry = (e: string) => rel(e).startsWith("app/admin/") || rel(e).startsWith("app/api/");
const customer = entries.filter((e) => !isAdminEntry(e) && !/\/route\.(ts|js)$/.test(e));
assert.ok(customer.length > 30, `customer entries found: ${customer.length}`);

// The walker really follows a customer page into the admin picker's chunk (next/dynamic).
const pickerReachers = customer.filter((e) => clientGraph(e).has(PICKER)).map(rel);
assert.ok(pickerReachers.some((e) => e.startsWith("app/[locale]/dashboard/")), "a tenant dashboard page's client graph holds the admin picker's chunk (dynamic import followed)");
assert.ok(pickerReachers.some((e) => clientGraph(path.join(ROOT, e)).has(PRICE_LABEL)), "…and its price label module");

// 1. No customer client graph reaches the rate card.
const offenders = customer.filter((e) => clientGraph(e).has(RATES)).map(rel);
assert.deepEqual(offenders, [], "a customer page's client graph reaches lib/finance/rates.ts");
console.log(`  ✓ ${customer.length} customer entries: no client graph reaches lib/finance/rates.ts (the picker chunk is in ${pickerReachers.length} of them)`);

// 2. Presence controls.
const adminUser = entries.filter((e) => rel(e).startsWith("app/admin/users/[userId]/") && clientGraph(e).has(RATES)).map(rel);
assert.ok(adminUser.length > 0, "an admin page's client graph reaches the rate card (EngineOverrideLine)");
assert.ok(reach(ROUTE).has(RATES), "the price route's server graph reaches the rate card");
const planted = new Map(edges);
planted.set(PRICE_LABEL, [...(edges.get(PRICE_LABEL) ?? []), RATES]);
const plantedOffenders = customer.filter((e) => clientGraph(e, planted).has(RATES));
assert.ok(plantedOffenders.length > 0, "RED: a planted value import of the rates in the picker's price module is caught");
console.log(`  ✓ presence: admin ${adminUser[0]} reaches it client-side; the route reaches it server-side; a planted client import → ${plantedOffenders.length} customer entries RED`);

console.log("engine-prices-client-graph: all assertions passed");
