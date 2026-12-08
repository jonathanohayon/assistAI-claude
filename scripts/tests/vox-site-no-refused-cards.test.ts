// The vox site renders no card whose route answers 404 to a vox account
// (lib/api/site-route-table.ts, VP 2026-12-08): walks the import graph from
// every app/vox-site/** file (relative and "@/" imports, .ts / .tsx /
// index) and fails if any reachable module
//   - is one of the reception settings / notification cards (API key, agent
//     URL, developer mode, post-call recap e-mail), or
//   - calls a write route the table refuses for vox (its path in code, not
//     in a comment).
// The walk is checked to reach what the vox site does use (set-password,
// delete-account, the connector wizard requests, the time-zone client).
// No network, no database. Run with:  npx tsx scripts/tests/vox-site-no-refused-cards.test.ts
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { SITE_ROUTES } from "../../lib/api/site-route-table";

const ROOT = new URL("../../", import.meta.url).pathname;
const rel = (abs: string) => relative(ROOT, abs);

function files(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
    .map((e) => join(e.parentPath ?? (e as unknown as { path: string }).path, e.name));
}
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = join(dirname(from), spec);
  else return null; // a package
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const IMPORT_RE = /(?:import|export)\s[^;]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|import\s*["']([^"']+)["']/g;

const reachable = new Set<string>();
const queue = files("app/vox-site");
assert.ok(queue.length > 20, "the vox site's files");
while (queue.length) {
  const f = queue.pop()!;
  if (reachable.has(f)) continue;
  reachable.add(f);
  const src = stripComments(readFileSync(f, "utf8"));
  for (const m of src.matchAll(IMPORT_RE)) {
    const r = resolveImport(f, m[1] ?? m[2] ?? m[3]);
    if (r && !reachable.has(r)) queue.push(r);
  }
}
const R = new Set([...reachable].map(rel));

// The walk reaches what the vox site does use.
for (const used of [
  "components/vox/settings-client.ts",
  "components/vox/delete-account-client.ts",
  "lib/connectors/client/wizard-requests.ts",
  "lib/connectors/client/connector-requests.ts",
  "components/vox/time-zone-client.ts",
]) {
  assert.ok(R.has(used), `the walk reaches ${used}`);
}

// No reception settings / notification card.
const CARDS = [
  "app/[locale]/dashboard/settings/api-key-section.tsx",
  "app/[locale]/dashboard/settings/agent-url-section.tsx",
  "app/[locale]/dashboard/settings/page.tsx",
  "components/bricks/DeveloperModeSwitch.tsx",
  "components/bricks/developer-mode-store.ts",
  "app/[locale]/dashboard/config/owner-email.ts",
  "app/[locale]/dashboard/config/owner-email-card.tsx",
  "app/[locale]/dashboard/config/owner-email-confirm.ts",
  "app/[locale]/dashboard/config/notifs-panel.tsx",
];
for (const c of CARDS) assert.ok(existsSync(join(ROOT, c)), `${c} exists (the list is current)`);
assert.deepEqual(CARDS.filter((c) => R.has(c)), [], "the vox site reaches none of the reception cards");

// No call to a write route the table refuses for vox (only the dashboard / onboarding paths are checked).
const voxRefused = [...new Set(SITE_ROUTES.filter((r) => r.vox === "refused").map((r) => r.path))];
// A path that prefixes an ALLOWED one (e.g. /api/dashboard/connectors is not refused) is matched exactly.
const offenders: string[] = [];
for (const f of R) {
  const src = stripComments(readFileSync(join(ROOT, f), "utf8"));
  for (const p of voxRefused) {
    const literal = p.replace(/\[id\]/g, "");
    const re = new RegExp(`["'\`]${literal.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?:["'\`?$]|/\\$\\{)`);
    if (re.test(src)) offenders.push(`${f}: ${p}`);
  }
}
assert.deepEqual(offenders, [], "the vox site calls no route refused for vox");
// The check itself: a literal call is caught.
assert.ok(new RegExp(`["'\`]/api/dashboard/api-key["'\`?$]`).test('fetch("/api/dashboard/api-key")'));

console.log(`vox-site-no-refused-cards: ${R.size} modules reachable from app/vox-site; no reception card, no vox-refused route (${voxRefused.length} paths)`);
