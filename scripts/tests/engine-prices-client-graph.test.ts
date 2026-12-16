// Issue #670: the admin engine prices never reach a CUSTOMER chunk. The
// price is the server's `cost` field (admin endpoints), labelled by ONE
// module, lib/admin-engine-cost.ts (no figure), called by the admin
// dropdowns (app/admin/engine-override/*) and by the « Moteur vocal » select
// (components/bricks/voice/VoiceAdminFields.tsx: a next/dynamic chunk the
// tenant dashboard loads for ADMINS only). The module holds no figure. The
// vox EngineSelect (shared with tenants) is price-free and never reaches it.
// The rate card is server-side; the reception select's costs loader
// (reception-engine-costs.ts, the admin catalogue fetch) only in the admin chunks: VoiceAdminFields and, since
// VP 16/12, reception's described admin kit (reception-admin-fields.ts, a dynamic import() for admins only).
// A static proof on the REAL import graph (no build), the walker of
// voice-style-opened-graph.test.ts with type-only imports skipped and
// dynamic imports followed:
//   1. No CUSTOMER entry's client graph reaches engine-ui.ts,
//      EngineChoiceRow.tsx or lib/finance/rates.ts; it reaches the label
//      module and the costs loader ONLY through VoiceAdminFields (cut it →
//      none); the vox EngineSelect reaches neither.
//   2. PRESENCE controls: the uncut graph DOES reach the label module from
//      a customer page (through that chunk: the walker follows); an admin
//      page reaches engine-ui.ts; a planted import of the label module in a
//      customer client file (VoiceBrick) → RED.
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
const LABELS = path.join(ROOT, "lib/admin-engine-cost.ts");
const ENGINE_UI = path.join(ROOT, "app/admin/engine-override/engine-ui.ts");
const DROPDOWN = path.join(ROOT, "app/admin/engine-override/EngineChoiceRow.tsx");
const ADMIN_CHUNK = path.join(ROOT, "components/bricks/voice/VoiceAdminFields.tsx");
// VP 16/12 (« described admin fields »): the reception mount's admin kit, reached ONLY through the dynamic import()
// inside ReceptionVoiceModule's loader (admins only: capability adminEngine): the second admin-only chunk.
const ADMIN_KIT = path.join(ROOT, "components/bricks/voice/reception-admin-fields.ts");
const RECEPTION_MOUNT = path.join(ROOT, "components/bricks/voice/ReceptionVoiceModule.tsx");
const TENANT_BRICK = path.join(ROOT, "components/bricks/voice/VoiceBrick.tsx");
const VOX_SELECT = path.join(ROOT, "components/vox/EngineSelect.tsx");
const COSTS_LOADER = path.join(ROOT, "components/bricks/voice/reception-engine-costs.ts");
for (const f of [RATES, LABELS, ENGINE_UI, DROPDOWN, ADMIN_CHUNK, ADMIN_KIT, RECEPTION_MOUNT, TENANT_BRICK, VOX_SELECT, COSTS_LOADER]) assert.ok(known.has(f), `${rel(f)} exists`);

// The detectors themselves.
assert.equal(stripTypeOnly('import type { EngineCost } from "@/lib/admin-engine-cost";\nimport { x } from "./y";').includes("admin-engine-cost"), false, "type-only import skipped");
assert.equal(stripTypeOnly('import { engineCostLabel } from "@/lib/admin-engine-cost";').includes("admin-engine-cost"), true, "value import kept");
assert.equal(stripTypeOnly('import { type EngineCost, engineCostLabel } from "@/lib/admin-engine-cost";').includes("admin-engine-cost"), true, "mixed import kept");
assert.ok(isClient(DROPDOWN) && !isClient(LABELS), "the client detector works");

const ENTRY = /^(page|layout|route|template|default|loading|error|global-error|not-found|forbidden|unauthorized|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(ts|tsx|js|jsx)$/;
const entries = files.filter((f) => rel(f).startsWith("app/") && ENTRY.test(path.basename(f)));
const isAdminEntry = (e: string) => rel(e).startsWith("app/admin/") || rel(e).startsWith("app/api/");
const customer = entries.filter((e) => !isAdminEntry(e) && !/\/route\.(ts|js)$/.test(e));
assert.ok(customer.length > 30, `customer entries found: ${customer.length}`);

// 1. Never: the admin dropdown modules, the rate card.
for (const target of [ENGINE_UI, DROPDOWN, RATES]) {
  const offenders = customer.filter((e) => clientGraph(e).has(target)).map(rel);
  assert.deepEqual(offenders, [], `a customer page's client graph reaches ${rel(target)}`);
}
// The label module: only through the two callers; the costs loader: only through the admin chunk.
const cut = new Map(edges);
cut.set(ADMIN_CHUNK, []);
cut.set(ADMIN_KIT, []);
const outsideChunk = customer.filter((e) => clientGraph(e, cut).has(LABELS)).map(rel);
assert.deepEqual(outsideChunk, [], "a customer page reaches lib/admin-engine-cost.ts outside the admin-only chunks (VoiceAdminFields, reception-admin-fields)");
assert.ok(!reach(VOX_SELECT).has(LABELS), "the vox EngineSelect (price-free) reaches the label module");
const cutLoader = new Map(edges);
cutLoader.set(ADMIN_CHUNK, []);
cutLoader.set(ADMIN_KIT, []);
assert.deepEqual(customer.filter((e) => clientGraph(e, cutLoader).has(COSTS_LOADER)).map(rel), [], "a customer page reaches the catalogue costs loader outside the admin chunk");

// 2. Presence controls.
const viaChunk = customer.filter((e) => clientGraph(e).has(LABELS)).map(rel);
assert.ok(viaChunk.some((e) => e.startsWith("app/[locale]/dashboard/")), "the walker follows a tenant page into the admin chunk down to the label module");
console.log(`  ✓ ${customer.length} customer entries: none reaches engine-ui.ts, EngineChoiceRow.tsx or lib/finance/rates.ts; ${viaChunk.length} reach lib/admin-engine-cost.ts and the costs loader ONLY via the admin-only chunks (VoiceAdminFields, reception-admin-fields); EngineSelect reaches neither`);
// The kit is a real path (the walker follows ReceptionVoiceModule's import()): cutting VoiceAdminFields alone, a
// tenant page still reaches the label module, through the kit; and the mount itself never value-imports it.
const onlyOld = new Map(edges);
onlyOld.set(ADMIN_CHUNK, []);
assert.ok(customer.some((e) => clientGraph(e, onlyOld).has(LABELS)), "presence: the walker reaches the label module through the reception admin kit's import()");
assert.doesNotMatch(stripTypeOnly(stripComments(readFileSync(RECEPTION_MOUNT, "utf8"))), /from\s*["']\.\/reception-admin-fields["']/, "ReceptionVoiceModule never value-imports the kit (dynamic import() only)");
const plantedMount = new Map(cut);
plantedMount.set(RECEPTION_MOUNT, [...(cut.get(RECEPTION_MOUNT) ?? []), LABELS]);
assert.ok(customer.some((e) => clientGraph(e, plantedMount).has(LABELS)), "RED: a planted value import of the label module in the reception mount is caught");
const adminUser = entries.filter((e) => rel(e).startsWith("app/admin/users/[userId]/") && clientGraph(e).has(ENGINE_UI)).map(rel);
assert.ok(adminUser.length > 0, "an admin page's client graph reaches engine-ui.ts (EngineOverrideLine)");
const planted = new Map(cut);
planted.set(TENANT_BRICK, [...(cut.get(TENANT_BRICK) ?? []), LABELS]);
const plantedOffenders = customer.filter((e) => clientGraph(e, planted).has(LABELS));
assert.ok(plantedOffenders.length > 0, "RED: a planted value import of the label module in a customer client file (VoiceBrick) is caught");
console.log(`  ✓ presence: admin ${adminUser[0]} reaches engine-ui.ts; a planted import in VoiceBrick → ${plantedOffenders.length} customer entries RED`);

console.log("engine-prices-client-graph: all assertions passed");
