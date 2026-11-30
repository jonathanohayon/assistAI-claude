// SITE11: aitamara.com (reception) stops offering Connect once vox is live
// and the sales tile once leads is live, each INDEPENDENTLY, through ONE
// switch (SITES_LIVE, lib/sites-live.ts). Pure parts + the REAL proxy:
//   1. SITES_LIVE naming neither vox nor leads: BYTE-IDENTICAL to origin/main
//      (fixtures/site11-reception-main.json, recorded from main with
//      scripts/tests/lib/site11-reception-record.ts): every proxy response
//      (status + every header), and the server-rendered dashboard data of
//      reception accounts (menu tiles / hrefs / CTA / badges, tenant and admin
//      view; the grant rule; the trial decision; the legacy card; canAdd);
//   2. the 4 combinations (none / vox / leads / vox+leads): grants
//      (siteAllows → wrong_site), tiles, pages, new connectors / campaigns,
//      the legacy card; leads and vox accounts never change;
//   3. the 308s: path, query, locale (vox has no Hebrew: /he → /fr), and
//      with each site live ONLY that site's paths change in the proxy;
//   4. the source guard: ONE reader of SITES_LIVE, every consumer named, the
//      call path (session-config, the campaign dispatcher) never asks.
// The existing-account test (session-config payload + the dispatcher's dial
// byte-identical before / after) is the DB suite
// scripts/tests/site11-reception-db.test.ts. Mock data only (example.com).
// Run with:  npx tsx scripts/tests/site11-reception-cleanup.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import type { Adapter, Fingerprint, NavInput, PackedData } from "./lib/site11-reception-probe";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ROOT = path.resolve(__dirname, "..", "..");
const FIXTURE = path.join(ROOT, "scripts/tests/fixtures/site11-reception-main.json");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s: string) => s.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "").replace(/\s\/\/.*$/gm, "");

type Env = Record<string, string | undefined>;

async function main() {
  for (const k of ["SITES_LIVE", "SITE_HOSTS", "SITE_PROXY_SECRET", "CLIENT_AGENT", "CAMPAIGN_DISPATCH"]) delete process.env[k];
  const { NextRequest } = await import("next/server");
  const { getRedirectUrl } = await import("next/experimental/testing/server");
  const probe = await import("./lib/site11-reception-probe");
  const proxy = (await import("../../proxy")).default;
  const nav = await import("../../lib/dashboard-nav");
  const gates = await import("../../lib/product-gates");
  const offers = await import("../../lib/site-offers");
  const live = await import("../../lib/sites-live");
  const trial = await import("../../lib/product-trial-decision");
  const caps = await import("../../lib/product-trial-caps");
  const legacy = await import("../../lib/connectors/legacy");
  const ent = await import("../../lib/connectors/entitlement");
  const limits = await import("../../lib/connectors/limits");
  const listView = await import("../../lib/connectors/list-view");

  // The branch's signatures: the site AND the moved entries threaded in, as
  // the layouts do (accountProductNav → navBlocks(…, site, nav.moved)).
  const adapter: Adapter = {
    nav: (i: NavInput) =>
      nav.navBlocks(i.door, gates.menuFor({ entries: i.entries as never }, i.role, i.features, i.env, i.site), i.asUserId, i.trials as never, i.site, gates.movedEntries(i.site, i.env)),
    siteAllows: (site, offer, env) => offers.siteAllows(site, offer as never, env),
    siteAllowsProducts: (site, products, env) => offers.siteAllowsProducts(site, products as never, env),
    trialStart: (product, account, env) => trial.trialStartDecision(product as never, account as never, env, caps.TRIAL_CAPS_ENFORCED),
    legacyCard: (input, account, env) => legacy.legacyConnectorView({ ...input, account }, env),
    canAdd: (account, count, env) => ent.canAddConnector(account as never, count, limits.defaultConnectorLimits(), env),
  };

  // ── 1. Byte-identical to origin/main while neither vox nor leads is live ──
  const fixture: { proxy: Fingerprint[]; data: PackedData } = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const now = await probe.probeProxy(proxy);
  assert.equal(now.length, fixture.proxy.length, "the same requests");
  assert.ok(now.length >= 800, "the probe covers the whole matrix");
  for (let i = 0; i < now.length; i++) assert.deepEqual(now[i], fixture.proxy[i], `proxy byte-identical to main: ${fixture.proxy[i].key}`);
  const rows = probe.probeData(adapter);
  const packed = probe.packData(rows);
  assert.equal(packed.rows, fixture.data.rows, "the same data rows");
  assert.equal(packed.keysSha, fixture.data.keysSha, "the same data keys, in order");
  for (let i = 0; i < rows.length; i++) {
    assert.equal(rows[i].value, fixture.data.values[fixture.data.order[i]], `dashboard data byte-identical to main: ${rows[i].key}`);
  }
  console.log(`ok: 1. ${now.length} proxy responses + ${rows.length} dashboard data rows byte-identical to origin/main (SITES_LIVE naming neither vox nor leads)`);

  // ── 2. The 4 combinations ─────────────────────────────────────────────
  const COMBOS: [string | undefined, { connect: boolean; sales: boolean }][] = [
    [undefined, { connect: false, sales: false }],
    ["vox", { connect: true, sales: false }],
    [" Leads ", { connect: false, sales: true }],
    ["vox,leads", { connect: true, sales: true }],
  ];
  const tenant = { site: "reception", role: "user" };
  const tiles = (env: Env, entries: string[], role: string | null, site: string | null = "reception", asUserId: string | null = null) => {
    const menu = gates.menuFor({ entries: entries as never }, role, { outbound_campaigns: true }, env, site);
    return nav
      .navBlocks("connect", menu, asUserId, undefined, site, gates.movedEntries(site, env))[0]
      .items.map((i) => i.id)
      .sort();
  };
  for (const [SITES_LIVE, moved] of COMBOS) {
    const env: Env = { SITES_LIVE, CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "on" };
    const label = `SITES_LIVE=${JSON.stringify(SITES_LIVE)}`;
    // The switch itself.
    assert.equal(live.movedOffReception("connect", env), moved.connect, `${label}: connect moved`);
    assert.equal(live.movedOffReception("sales", env), moved.sales, `${label}: sales moved`);
    const expectMoved = [...(moved.connect ? ["connect"] : []), ...(moved.sales ? ["sales"] : [])];
    assert.deepEqual(live.receptionMovedOffers(env), expectMoved, `${label}: receptionMovedOffers`);
    // Grants: reception loses exactly the moved offers; an unknown site reads as reception.
    for (const site of ["reception", null, undefined, "", "evil"]) {
      assert.equal(offers.siteAllows(site, "connect", env), !moved.connect, `${label} ${site}: siteAllows connect`);
      assert.equal(offers.siteAllows(site, "sales", env), !moved.sales, `${label} ${site}: siteAllows sales`);
      assert.equal(offers.siteAllows(site, "reception", env), true, `${label} ${site}: reception always`);
    }
    assert.deepEqual(offers.siteOffersNow("reception", env), ["reception", ...(moved.sales ? [] : ["sales"]), ...(moved.connect ? [] : ["connect"])]);
    assert.equal(offers.siteAllowsProducts("reception", ["reception", "connect"], env), !moved.connect);
    assert.equal(offers.siteAllowsProducts("reception", ["reception_multi", "sales"], env), !moved.sales);
    // A product the account already HOLDS is not a new grant: its re-order (renewal) passes.
    assert.equal(offers.siteAllowsProducts("reception", ["reception", "connect"], env, ["reception", "connect"]), true, `${label}: a held Connect re-orders`);
    assert.equal(offers.siteAllowsProducts("reception", ["reception_multi", "sales"], env, ["reception_multi", "sales"]), true, `${label}: a held sales re-orders`);
    assert.equal(offers.siteAllowsProducts("reception", ["reception", "connect", "sales"], env, ["reception", "connect"]), !moved.sales, `${label}: held Connect + NEW sales`);
    assert.equal(offers.siteAllowsProducts("vox", ["reception", "connect"], env, ["reception", "connect"]), false, `${label}: vox's own refusal unchanged, held or not`);
    assert.equal(offers.siteAllowsProducts("leads", ["connect"], env, ["connect"]), false, `${label}: leads's own refusal unchanged, held or not`);
    // Leads and vox accounts never change.
    assert.deepEqual(offers.siteOffersNow("vox", env), ["connect"], `${label}: vox = Connect`);
    assert.deepEqual(offers.siteOffersNow("leads", env), ["sales"], `${label}: leads = sales`);
    assert.deepEqual(gates.movedEntries("vox", env), []);
    assert.deepEqual(gates.movedEntries("leads", env), []);
    assert.deepEqual(gates.movedEntries("reception", env), expectMoved);
    // The trial start (tenant + admin POST, and `startable`): wrong_site for the moved one.
    const acc = { subscriptionPlan: "global", subscriptionStatus: "active", products: { base: "reception", addons: [] }, trialledProducts: [], site: "reception" };
    const startOf = (p: "connect" | "sales") => trial.trialStartDecision(p, acc, { ...env, PRODUCT_TRIALS: "on" }, caps.TRIAL_CAPS_ENFORCED);
    assert.equal((startOf("connect") as { code?: string }).code === "wrong_site", moved.connect, `${label}: connect trial wrong_site`);
    assert.equal((startOf("sales") as { code?: string }).code === "wrong_site", moved.sales, `${label}: sales trial wrong_site`);
    // Tiles: a NOT-owned moved tile goes; an owned one stays; reception never goes.
    const none = tiles(env, ["reception"], "user");
    assert.deepEqual(none, ["reception", ...(moved.sales ? [] : ["sales"]), ...(moved.connect ? [] : ["connect"])].sort(), `${label}: tiles of a reception-only account`);
    assert.deepEqual(tiles(env, ["reception"], "user", null), none, `${label}: a NULL site reads as reception`);
    assert.deepEqual(tiles(env, ["reception"], "user", "reception", "00000000-0000-4000-8000-0000000b1101"), none, `${label}: the admin tenant view = the tenant's menu`);
    // Connect owned (entitled + CLIENT_AGENT all) → the tile stays; sales is never owned by a reception tenant (gate: plan feature).
    const owner = tiles(env, ["reception", "connect"], "user");
    assert.ok(owner.includes("connect"), `${label}: an account OWNING Connect keeps its tile`);
    assert.deepEqual(tiles(env, ["reception"], "admin"), ["connect", "reception", "sales"], `${label}: an admin's own menu keeps everything`);
    // The tenant product pages: 404 exactly where the tile went.
    const menu = gates.menuFor({ entries: ["reception"] }, "user", {}, env, "reception");
    assert.equal(gates.productPageMoved(menu, gates.movedEntries("reception", env), "connect"), moved.connect);
    assert.equal(gates.productPageMoved(menu, gates.movedEntries("reception", env), "sales"), moved.sales);
    assert.equal(gates.productPageMoved(menu, gates.movedEntries("reception", env), "reception"), false);
    const ownerMenu = gates.menuFor({ entries: ["reception", "connect"] }, "user", {}, env, "reception");
    assert.equal(gates.productPageMoved(ownerMenu, gates.movedEntries("reception", env), "connect"), false, `${label}: an owner keeps its Connect page`);
    // New connectors / campaigns: refused on a reception tenant only.
    assert.equal(live.newResourceRefused(tenant, "connect", env), moved.connect, `${label}: new connector refused`);
    assert.equal(live.newResourceRefused(tenant, "sales", env), moved.sales, `${label}: new campaign refused`);
    assert.equal(live.newResourceRefused({ site: "reception", role: "admin" }, "connect", env), false, "an admin account: never");
    assert.equal(live.newResourceRefused({ site: "vox", role: "user" }, "connect", env), false, "a vox account: never");
    assert.equal(live.newResourceRefused({ site: "leads", role: "user" }, "sales", env), false, "a leads account: never");
    const canAdd = ent.canAddConnector({ subscriptionStatus: "active", role: "user", site: "reception" }, 0, limits.defaultConnectorLimits(), env);
    assert.deepEqual(canAdd, moved.connect ? { ok: false, reason: "wrong_site" } : { ok: true }, `${label}: canAdd`);
    // The legacy card (ON and OFF): gone with Connect, for a reception tenant.
    for (const enabled of [true, false]) {
      const card = legacy.legacyConnectorView(
        {
          connectorRowCount: 0,
          toolsConfig: probe.legacyTools(enabled),
          mainNumber: { phoneNumber: "+15550001101", label: "" },
          account: tenant,
        },
        env,
      );
      assert.equal(card === null, moved.connect, `${label}: legacy card (enabled=${enabled}) ${moved.connect ? "gone" : "shown"}`);
      assert.equal(legacy.legacyCardOffered(tenant, env), !moved.connect);
      assert.equal(legacy.legacyCardOffered({ site: "vox", role: "user" }, env), true, "vox: its own rule");
    }
    console.log(`ok: 2. ${label}: connect ${moved.connect ? "MOVED" : "stays"}, sales ${moved.sales ? "MOVED" : "stays"} (grants, tiles, pages, creates, legacy card)`);
  }
  // The reception list view: wrong_site shows no add button (the "soon" line).
  const page = {
    connectors: [],
    limits: { max: 5, used: 0, inTrial: false },
    canAdd: { ok: false, reason: "wrong_site" },
    legacyConversion: { willConvert: false, numberE164: null },
  };
  const lv = listView.connectorsListView({ page: page as never, extraPrice: null, basePrice: null });
  assert.deepEqual(lv.add, { kind: "soon" }, "reception list: wrong_site = no add button");

  // ── 3. The 308s and the proxy per live site ───────────────────────────
  const call = (p: string, host = "aitamara.example.com") =>
    proxy(new NextRequest(`http://localhost:8080${p}`, { headers: { host, "accept-language": "fr" } }));
  const setLive = (v: string | undefined) => {
    process.env.SITE_HOSTS = probe.PROBE_HOSTS;
    process.env.SITE_PROXY_SECRET = probe.PROBE_SECRET;
    if (v === undefined) delete process.env.SITES_LIVE;
    else process.env.SITES_LIVE = v;
  };
  const CONNECT: [string, string][] = [
    ["/fr/connect", "https://vox.aitamara.example.com/fr"],
    ["/en/connect?utm=a&b=2", "https://vox.aitamara.example.com/en?utm=a&b=2"],
    ["/he/connect", "https://vox.aitamara.example.com/fr"],
    ["/he/connect/setup?x=1", "https://vox.aitamara.example.com/fr/setup?x=1"],
    ["/connect", "https://vox.aitamara.example.com/"],
    ["/connect/setup?x=1", "https://vox.aitamara.example.com/setup?x=1"],
  ];
  const SALES: [string, string][] = [
    ["/fr/sales", "https://leads.aitamara.example.com/fr"],
    ["/he/sales?x=1", "https://leads.aitamara.example.com/he?x=1"],
    ["/en/sales/demo?a=b", "https://leads.aitamara.example.com/en/demo?a=b"],
    ["/sales", "https://leads.aitamara.example.com/"],
  ];
  for (const [SITES_LIVE, moved] of COMBOS) {
    setLive(SITES_LIVE);
    for (const [p, want] of CONNECT) {
      const res = await call(p);
      if (moved.connect) {
        assert.equal(res.status, 308, `${SITES_LIVE} ${p}: 308`);
        assert.equal(getRedirectUrl(res), want, `${SITES_LIVE} ${p} → ${want}`);
      } else assert.notEqual(res.status, 308, `${SITES_LIVE} ${p}: stays on reception`);
    }
    for (const [p, want] of SALES) {
      const res = await call(p);
      if (moved.sales) {
        assert.equal(res.status, 308, `${SITES_LIVE} ${p}: 308`);
        assert.equal(getRedirectUrl(res), want, `${SITES_LIVE} ${p} → ${want}`);
      } else assert.notEqual(res.status, 308, `${SITES_LIVE} ${p}: stays on reception`);
    }
  }
  // With ONE site live, only that site's reception paths differ from main.
  const CONNECT_PATH = / (?:\/(?:fr|he|en))?\/connect(?:\/|\?|$)/;
  const SALES_PATH = / (?:\/(?:fr|he|en))?\/sales(?:\/|\?|$)/;
  for (const [add, re, other] of [
    ["vox", CONNECT_PATH, SALES_PATH],
    ["leads", SALES_PATH, CONNECT_PATH],
  ] as const) {
    const changed = await probe.probeProxy(proxy, (env) => ({ ...env, SITES_LIVE: [env.SITES_LIVE, add].filter(Boolean).join(",") }));
    // The leads host itself opens with leads live (SITE10's rule, not this one): left out.
    const diff = changed.filter((f, i) => JSON.stringify(f) !== JSON.stringify(fixture.proxy[i]) && !f.key.includes(" leads.aitamara.example.com "));
    for (const f of diff) {
      assert.match(f.key, re, `${add} live: only its own paths change (${f.key})`);
      assert.doesNotMatch(f.key, other, `${add} live: the other site's paths never change (${f.key})`);
      assert.ok(f.key.includes(" aitamara.example.com "), `${add} live: only reception's apex changes (${f.key})`);
      assert.equal(f.status, 308, `${add} live: a change is a 308 (${f.key})`);
    }
    assert.ok(diff.length > 0, `${add} live: its paths did move`);
    console.log(`ok: 3. ${add} live: ${diff.length} reception responses change, all 308 on its own paths`);
  }
  for (const k of ["SITES_LIVE", "SITE_HOSTS", "SITE_PROXY_SECRET"]) delete process.env[k];

  // ── 4. The source guard ───────────────────────────────────────────────
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(path.join(ROOT, dir))) {
      const rel = path.join(dir, f);
      if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(f)) files.push(rel);
    }
  };
  for (const d of ["app", "lib", "components"]) walk(d);
  files.push("proxy.ts");
  // ONE reader of the switch: lib/sites-live.ts (process.env.SITES_LIVE / env.SITES_LIVE).
  const readers = files.filter((f) => /\bSITES_LIVE\b/.test(strip(read(f))));
  assert.deepEqual(readers, ["lib/sites-live.ts"], "SITES_LIVE is read in lib/sites-live.ts only");
  // Every SITE11 consumer asks the shared helpers (renaming one around fails the behaviour tests above too).
  const CONSUMERS: Record<string, RegExp> = {
    "proxy.ts": /movedOffReception\(offer\)/,
    "lib/site-offers.ts": /movedOffReception\(o, env\)/,
    "lib/product-gates.ts": /movedOffAccountSite\(site, e, env\)/,
    "lib/dashboard-nav.ts": /!moved\.includes\(e\) \|\| menu\[e\]\.state === "owned"/,
    "app/[locale]/dashboard/layout.tsx": /navBlocks\(.*nav\.trials, me\?\.site, nav\.moved\)/,
    "app/admin/users/[userId]/layout.tsx": /navBlocks\(.*nav\.trials, target\.site, nav\.moved\)/,
    "lib/leads-dashboard.ts": /navBlocks\(.*nav\.trials, u\.site, nav\.moved\)/,
    "app/[locale]/dashboard/agent/page.tsx": /if \(productPageMoved\(menu, moved, "connect"\)\) notFound\(\);/,
    "app/[locale]/dashboard/sales/page.tsx": /if \(productPageMoved\(menu, moved, "sales"\)\) notFound\(\);/,
    "lib/connectors/legacy.ts": /if \(input\.account && !legacyCardOffered\(input\.account, env\)\) return null;/,
    "lib/connectors/page.ts": /account: \{ site: account\.site, role: account\.role \}/,
    "lib/connectors/entitlement.ts": /newResourceRefused\(\{ site: account\.site, role: account\.role \}, "connect", env\)/,
    "lib/connectors/write.ts": /const wrongSite = await siteRefusal\(a\.userId, null\);/,
    "app/api/dashboard/tools/route.ts": /!legacyCardOffered\(account\)/,
    "app/api/dashboard/tools/client-agent/test/route.ts": /if \(!legacyCardOffered\(user\)\) return NextResponse\.json\(WRONG_SITE, \{ status: 409 \}\);/,
    "lib/campaigns/plan-gate.ts": /newResourceRefused\(account, "sales"\)/,
    "lib/order-create.ts": /siteAllowsProducts\(user\.site, \[raw\.base, \.\.\.raw\.addons\], env, held \? \[held\.base, \.\.\.held\.addons\] : \[\]\)/,
    "app/api/dashboard/campaigns/route.ts": /const wrongSite = await newCampaignSiteRefusal\(r\.userId\);\s*if \(wrongSite\) return wrongSite;/,
  };
  for (const [f, re] of Object.entries(CONSUMERS)) assert.match(strip(read(f)), re, `${f} asks the SITE11 rule`);
  // write.ts: the refusal precedes every other step of create / patch / test.
  const write = strip(read("lib/connectors/write.ts"));
  assert.match(write, /createConnector\([^)]*\): Promise<WriteOutcome> \{\s*const wrongSite = await siteRefusal\(a\.userId, null\);\s*if \(wrongSite\) return wrongSite;\s*const unsafe/);
  assert.equal((write.match(/const legacyGone = await siteRefusal\(a\.userId, id\);\s*if \(legacyGone\) return legacyGone;/g) ?? []).length, 2, "patch + test");
  // The call path and the dispatcher never ask any of it (calls and running campaigns unchanged).
  const CALL_PATH = files.filter((f) => /^lib\/agent\/|^app\/api\/agent\/|^lib\/campaigns\/dispatch|^app\/api\/cron\/campaign|^lib\/connectors\/route/.test(f));
  assert.ok(CALL_PATH.length > 5, "the call-path files were found");
  for (const f of CALL_PATH) {
    const src = strip(read(f));
    assert.doesNotMatch(src, /sites-live|movedOff|newResourceRefused|legacyCardOffered|receptionMovedOffers/, `${f}: the call path never asks SITE11`);
  }
  // site-offers stays client-safe (no server import added).
  assert.doesNotMatch(read("lib/site-offers.ts"), /from "@\/lib\/db|from "\.\/db|next\/server/);
  assert.doesNotMatch(read("lib/sites-live.ts"), /^import (?!\{ isSite, type Site \} from "\.\/sites";)/m, "sites-live imports lib/sites.ts only");
  console.log("ok: 4. source guard: one SITES_LIVE reader, every consumer, the call path never asks");

  console.log("ALL SITE11 TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
