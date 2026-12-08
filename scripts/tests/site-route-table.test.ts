// The site classification of every dashboard / onboarding write route
// (lib/api/site-route-table.ts):
// 1. Discovery: every app/api/dashboard/**/route.ts and
//    app/api/onboarding/**/route.ts is read; each exported POST / PUT / PATCH /
//    DELETE (function, const or `export { x as POST }`) must be in the table
//    exactly once, and the table may not name a route or method that does not
//    exist. A route file with `export *` fails (its methods can't be read).
// 2. Every "refused" route (vox or leads) calls receptionOnlyRefusal in that
//    handler, BEFORE the body is read and before any side effect the route
//    has (db, rate limit, send, dial, crawl, render). The behaviour itself is
//    driven against a real Postgres in scripts/tests/vox-reception-routes-db.test.ts.
// 3. The pending lists are PINNED, per site: an entry may leave (moved to
//    refused / allowed) but never join. A new pending route fails here.
// 4. The pure decision (lib/api/site-guard.ts receptionOnlyRefused): admin
//    sessions never refused; vox / leads targets refused; reception, missing
//    and unknown sites read as reception.
// No network, no database. Run with:  npx tsx scripts/tests/site-route-table.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { SITE_ROUTES, type SiteRoute } from "../../lib/api/site-route-table";
import { receptionOnlyRefused } from "../../lib/api/site-guard";

const ROOT = new URL("../../", import.meta.url).pathname;
const WRITE = ["POST", "PUT", "PATCH", "DELETE"] as const;

// ── 1. Discovery ─────────────────────────────────────────────────────────
function routeFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name === "route.ts")
    .map((e) => relative(ROOT, join(e.parentPath ?? (e as unknown as { path: string }).path, e.name)))
    .sort();
}
const FILES = [...routeFiles("app/api/dashboard"), ...routeFiles("app/api/onboarding")];
assert.ok(FILES.length > 30, `expected the dashboard / onboarding routes, found ${FILES.length}`);
const urlPath = (file: string) => "/" + file.replace(/^app\//, "").replace(/\/route\.ts$/, "");

function writeExports(src: string): string[] {
  const out = new Set<string>();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var)\s+(POST|PUT|PATCH|DELETE)\b/g)) out.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && (WRITE as readonly string[]).includes(name)) out.add(name);
    }
  }
  return [...out].sort();
}

const found = new Map<string, string>(); // "PATH METHOD" → file
for (const f of FILES) {
  const src = readFileSync(join(ROOT, f), "utf8");
  assert.ok(!/export\s*\*/.test(src), `${f}: "export *" hides its methods; export them by name`);
  for (const m of writeExports(src)) found.set(`${urlPath(f)} ${m}`, f);
}
assert.ok(found.size >= 50, `discovery found only ${found.size} write handlers`);

const key = (r: SiteRoute) => `${r.path} ${r.method}`;
const tableKeys = SITE_ROUTES.map(key);
const dupes = tableKeys.filter((k, i) => tableKeys.indexOf(k) !== i);
assert.deepEqual(dupes, [], "a route + method is classified twice");
const unclassified = [...found.keys()].filter((k) => !tableKeys.includes(k));
assert.deepEqual(unclassified, [], "write route(s) missing from lib/api/site-route-table.ts: classify each one (vox + leads)");
const ghosts = tableKeys.filter((k) => !found.has(k));
assert.deepEqual(ghosts, [], "the table names route(s) / method(s) that do not exist");
for (const r of SITE_ROUTES) {
  for (const s of [r.vox, r.leads]) assert.ok(["allowed", "refused", "pending"].includes(s), `${key(r)}: bad status ${s}`);
}

// The guard rejects an unclassified route: a synthetic extra handler is caught.
{
  const extra = new Map(found);
  extra.set("/api/dashboard/brand-new POST", "app/api/dashboard/brand-new/route.ts");
  assert.deepEqual([...extra.keys()].filter((k) => !tableKeys.includes(k)), ["/api/dashboard/brand-new POST"]);
  assert.deepEqual(writeExports("export { handler as POST, other as GET };"), ["POST"]);
  assert.deepEqual(writeExports("export const DELETE = async () => {};\nexport async function PUT() {}"), ["DELETE", "PUT"]);
}

// ── 2. Refused routes call the guard first ───────────────────────────────
function handlerBody(src: string, method: string): string {
  const start = src.search(new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\s*\\(`));
  assert.ok(start >= 0, `handler ${method} must be an exported function (to be checked)`);
  const next = src.slice(start + 1).search(/\nexport\s/);
  return next < 0 ? src.slice(start) : src.slice(start, start + 1 + next);
}
// Anything that reads the body or has a side effect must come after the guard.
const EFFECTS = [
  "req.json(",
  "parseJsonBody(",
  "db.",
  "db\n",
  "consumeRateLimit(",
  "extractSheetDraft(",
  "warmGreetingAudioForUser(",
  "runWhatsAppTest(",
  "callMeMode(",
  "dialCallMe(",
  "runClientAgentTest(",
  "tests.hit(",
  "logEvent(",
];
const refused = SITE_ROUTES.filter((r) => r.vox === "refused" || r.leads === "refused");
assert.equal(refused.length, 5);
for (const r of refused) {
  // The guard covers every non-reception site: a route refused for one is refused for both.
  assert.equal(r.vox, "refused", `${key(r)}: refused for leads but not vox`);
  assert.equal(r.leads, "refused", `${key(r)}: refused for vox but not leads`);
  const file = found.get(key(r))!;
  const body = handlerBody(readFileSync(join(ROOT, file), "utf8"), r.method);
  const at = body.indexOf("receptionOnlyRefusal(");
  assert.ok(at > 0, `${key(r)}: must call receptionOnlyRefusal (lib/api/site-guard.ts)`);
  assert.match(body.slice(at, at + 200), /if \(siteRefusal\) return siteRefusal;/, `${key(r)}: must return the refusal`);
  for (const e of EFFECTS) {
    const i = body.indexOf(e);
    assert.ok(i < 0 || i > at, `${key(r)}: "${e.trim()}" runs before receptionOnlyRefusal`);
  }
}

// ── 3. Pending may only shrink ───────────────────────────────────────────
// PINNED on 2026-12-07. Remove a line when its route leaves "pending"; never add one.
const PINNED_PENDING_VOX = [
  "/api/dashboard/calendar DELETE",
  "/api/dashboard/calendar PUT",
  "/api/dashboard/campaigns POST",
  "/api/dashboard/campaigns/[id] DELETE",
  "/api/dashboard/campaigns/[id] PATCH",
  "/api/dashboard/campaigns/[id]/contacts POST",
  "/api/dashboard/campaigns/[id]/import POST",
  "/api/dashboard/campaigns/[id]/status POST",
  "/api/dashboard/campaigns/[id]/test-call POST",
  "/api/dashboard/campaigns/learn POST",
  "/api/dashboard/company-sheet PUT",
  "/api/dashboard/contacts DELETE",
  "/api/dashboard/contacts PUT",
  "/api/dashboard/forwarding-test DELETE",
  "/api/dashboard/forwarding-test POST",
  "/api/dashboard/orders POST",
  "/api/dashboard/outbound-agents POST",
  "/api/dashboard/outbound-agents/[id] DELETE",
  "/api/dashboard/outbound-agents/[id] PATCH",
  "/api/dashboard/sheets POST",
  "/api/dashboard/sync-now POST",
  "/api/dashboard/tile-toggles POST",
  "/api/dashboard/tools PUT",
  "/api/onboarding/provision POST",
];
const PINNED_PENDING_LEADS = [
  "/api/dashboard/account PUT",
  "/api/dashboard/agent-brain PUT",
  "/api/dashboard/agent-url DELETE",
  "/api/dashboard/agent-url POST",
  "/api/dashboard/api-key DELETE",
  "/api/dashboard/api-key POST",
  "/api/dashboard/calendar DELETE",
  "/api/dashboard/calendar PUT",
  "/api/dashboard/company-sheet PUT",
  "/api/dashboard/connectors POST",
  "/api/dashboard/connectors/[id] DELETE",
  "/api/dashboard/connectors/[id] PATCH",
  "/api/dashboard/connectors/[id]/test POST",
  "/api/dashboard/connectors/numbers/claim POST",
  "/api/dashboard/contacts DELETE",
  "/api/dashboard/contacts PUT",
  "/api/dashboard/forwarding-test DELETE",
  "/api/dashboard/forwarding-test POST",
  "/api/dashboard/notifications/email PUT",
  "/api/dashboard/notifications/email-test POST",
  "/api/dashboard/notifications/email/code POST",
  "/api/dashboard/notifications/email/confirm POST",
  "/api/dashboard/orders POST",
  "/api/dashboard/sheets POST",
  "/api/dashboard/sync-now POST",
  "/api/dashboard/tile-toggles POST",
  "/api/dashboard/tools PUT",
];
const pendingOf = (site: "vox" | "leads") => SITE_ROUTES.filter((r) => r[site] === "pending").map(key).sort();
const grew = (site: "vox" | "leads", pinned: string[]) => pendingOf(site).filter((k) => !pinned.includes(k));
assert.deepEqual(grew("vox", PINNED_PENDING_VOX), [], "vox pending list grew: pending may only shrink");
assert.deepEqual(grew("leads", PINNED_PENDING_LEADS), [], "leads pending list grew: pending may only shrink");
// The check itself catches a growth.
assert.deepEqual(["/api/dashboard/x POST"].filter((k) => !PINNED_PENDING_VOX.includes(k)), ["/api/dashboard/x POST"]);

// ── 4. The pure decision ─────────────────────────────────────────────────
for (const site of ["vox", "leads"]) {
  assert.equal(receptionOnlyRefused({ sessionRole: "user", targetSite: site }), true, `tenant on ${site}`);
  assert.equal(receptionOnlyRefused({ sessionRole: "admin", targetSite: site }), false, `admin on ${site}`);
}
for (const site of ["reception", null, undefined, "", "mars"]) {
  assert.equal(receptionOnlyRefused({ sessionRole: "user", targetSite: site }), false, `tenant on ${String(site)}`);
  assert.equal(receptionOnlyRefused({ sessionRole: "admin", targetSite: site }), false);
}
assert.equal(receptionOnlyRefused({ sessionRole: null, targetSite: "vox" }), true);

console.log(
  `site-route-table: ${found.size} write handlers classified; refused ${refused.length}; pending vox ${pendingOf("vox").length}, leads ${pendingOf("leads").length}`,
);
