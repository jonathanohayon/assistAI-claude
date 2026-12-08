// The site classification of every dashboard / onboarding write route
// (lib/api/site-route-table.ts):
// 1. Discovery: every app/api/dashboard/**/route.ts and
//    app/api/onboarding/**/route.ts is read; each exported POST / PUT / PATCH /
//    DELETE (function, const or `export { x as POST }`) must be in the table
//    exactly once, and the table may not name a route or method that does not
//    exist. A route file with `export *` fails (its methods can't be read).
// 2. Every route with a "refused" site calls receptionOnlyRefusal /
//    siteOnlyRefusal in that handler, with exactly reception + the sites the
//    table does not refuse, BEFORE the body is read and before any side effect
//    or other gate the route has (db, rate limit, send, dial, crawl, render,
//    plan gate, Google token); a route that refuses no site never calls it.
//    The behaviour is driven against a real Postgres in
//    scripts/tests/vox-reception-routes-db.test.ts (the first five) and
//    scripts/tests/site-routes-pending-db.test.ts (the rest).
// 3. The pending lists are PINNED, per site: an entry may leave (moved to
//    refused / allowed) but never join. A new pending route fails here.
// 4. The pure decisions (lib/api/site-guard.ts receptionOnlyRefused,
//    siteRouteRefused): admin sessions never refused; a target outside the
//    route's sites refused; missing and unknown sites read as reception.
// No network, no database. Run with:  npx tsx scripts/tests/site-route-table.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { SITE_ROUTES, type SiteRoute } from "../../lib/api/site-route-table";
import { receptionOnlyRefused, siteRouteRefused } from "../../lib/api/site-guard";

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
  "request.json(",
  "jsonBody(",
  "outboundCampaignsGate(",
  "getTenantGoogleClients(",
  "requireTenantSheet(",
  "syncTenantCalendarToSheet(",
  "handleSendRecapEmailCode(",
  "handleConfirmRecapEmailCode(",
  "handleEmailTest(",
  "saveOwnerRecapEmail(",
  "createConnector(",
  "patchConnector(",
  "deleteConnector(",
  "testConnector(",
  "claimNumber(",
  "onboardingProvisionFor(",
  "setAgentBrain(",
  "generateAgentToken(",
  "generateApiKey(",
  "revokeApiKey(",
  "revokeAgentToken(",
];
const refused = SITE_ROUTES.filter((r) => r.vox === "refused" || r.leads === "refused");
// Routes whose handler resolves its own scope: the guard is a dep, called
// right after the scope (the text that marks the scope's end in the handler).
const DELEGATED: Record<string, { file: string; after: string }> = {
  "/api/dashboard/notifications/email-test POST": { file: "lib/email-test/handler.ts", after: 'if ("forbidden" in target) return fail("forbidden", 403);' },
  "/api/dashboard/notifications/email/code POST": { file: "lib/recap-email-code/handler.ts", after: 'if ("forbidden" in t) return { response: fail("forbidden", 403) };' },
  "/api/dashboard/notifications/email/confirm POST": { file: "lib/recap-email-code/handler.ts", after: 'if ("forbidden" in t) return { response: fail("forbidden", 403) };' },
};
// The sites a guarded route must stay open to: reception, plus every site the table does not refuse.
const openSites = (r: SiteRoute) => ["reception", ...(["leads", "vox"] as const).filter((s) => r[s] !== "refused")].sort();
function guardCall(body: string): { at: number; sites: string[] } | null {
  const rec = body.indexOf("receptionOnlyRefusal(");
  if (rec >= 0) return { at: rec, sites: ["reception"] };
  const m = /siteOnlyRefusal\([^,]+,\s*\[([^\]]*)\]\)/.exec(body);
  if (!m) return null;
  const sites = [...m[1].matchAll(/"([a-z]+)"/g)].map((x) => x[1]).sort();
  return { at: m.index, sites };
}
for (const r of refused) {
  const file = found.get(key(r))!;
  const body = handlerBody(readFileSync(join(ROOT, file), "utf8"), r.method);
  const g = guardCall(body);
  assert.ok(g && g.at > 0, `${key(r)}: must call receptionOnlyRefusal / siteOnlyRefusal (lib/api/site-guard.ts)`);
  assert.deepEqual(g.sites, openSites(r), `${key(r)}: the guard's sites must be reception + the sites the table does not refuse`);
  // Delegated form: the route hands the guard to a handler that resolves its
  // own scope (lib/email-test, lib/recap-email-code); the handler must call
  // it right after its scope, before anything else (checked below).
  if (/siteRefusal: \(userId\) => siteOnlyRefusal\(userId, /.test(body)) {
    const handler = DELEGATED[key(r)];
    assert.ok(handler, `${key(r)}: delegates the site guard to an unknown handler`);
    const src = readFileSync(join(ROOT, handler.file), "utf8");
    const at = src.indexOf(handler.after);
    assert.ok(at > 0, `${handler.file}: scope resolution not found`);
    const rest = src.slice(at);
    const call = rest.indexOf("deps.siteRefusal(");
    assert.ok(call > 0, `${handler.file}: must call deps.siteRefusal`);
    assert.match(rest.slice(call, call + 200), /if \(siteRefusal\) return/, `${handler.file}: must return the refusal`);
    for (const e of ["deps.siteOf(", "deps.senderConfigured(", "deps.claim(", "deps.loadContact(", "deps.send(", "req.json("]) {
      const i = rest.indexOf(e);
      assert.ok(i < 0 || i > call, `${handler.file}: "${e}" runs before deps.siteRefusal`);
    }
    continue;
  }
  assert.match(body.slice(g.at, g.at + 300), /if \(siteRefusal\) return siteRefusal;/, `${key(r)}: must return the refusal`);
  for (const e of EFFECTS) {
    const i = body.indexOf(e);
    assert.ok(i < 0 || i > g.at, `${key(r)}: "${e.trim()}" runs before the site guard`);
  }
}
// A route no site refuses never calls the guard (an "allowed" / "pending" site is never 404'd by it).
for (const r of SITE_ROUTES.filter((x) => x.vox !== "refused" && x.leads !== "refused")) {
  const body = handlerBody(readFileSync(join(ROOT, found.get(key(r))!), "utf8"), r.method);
  assert.equal(guardCall(body), null, `${key(r)}: calls the site guard but the table refuses no site`);
}
// The check itself: a guard naming the wrong sites is caught.
assert.deepEqual(guardCall('siteOnlyRefusal(r.userId, ["reception", "vox"])')!.sites, ["reception", "vox"]);
assert.notDeepEqual(guardCall('siteOnlyRefusal(r.userId, ["reception", "vox"])')!.sites, openSites({ path: "x", method: "POST", vox: "refused", leads: "allowed" }));

// ── 3. Pending may only shrink ───────────────────────────────────────────
// PINNED on 2026-12-07 (#585: vox 24, leads 27), shrunk on 2026-12-08 to what
// remains (none: the VP decided leads agent-url, refused). Remove a line when its route leaves "pending"; never add one.
const PINNED_PENDING_VOX: string[] = [];
const PINNED_PENDING_LEADS: string[] = [];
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
// A route open to reception + leads: vox refused, leads and reception served, admins never refused.
const RL = ["reception", "leads"] as const;
assert.equal(siteRouteRefused({ sessionRole: "user", targetSite: "vox", allowedSites: RL }), true);
assert.equal(siteRouteRefused({ sessionRole: "user", targetSite: "leads", allowedSites: RL }), false);
assert.equal(siteRouteRefused({ sessionRole: "user", targetSite: null, allowedSites: RL }), false);
assert.equal(siteRouteRefused({ sessionRole: "admin", targetSite: "vox", allowedSites: RL }), false);
// Reception + vox: leads refused.
assert.equal(siteRouteRefused({ sessionRole: "user", targetSite: "leads", allowedSites: ["reception", "vox"] }), true);
assert.equal(siteRouteRefused({ sessionRole: "user", targetSite: "vox", allowedSites: ["reception", "vox"] }), false);

console.log(
  `site-route-table: ${found.size} write handlers classified; refused ${refused.length}; pending vox ${pendingOf("vox").length}, leads ${pendingOf("leads").length}`,
);
