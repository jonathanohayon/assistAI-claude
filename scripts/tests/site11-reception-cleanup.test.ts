// SITE11: aitamara.com (reception) stops offering Connect once vox is live
// and the sales tile once leads is live, each INDEPENDENTLY, through ONE
// switch (SITES_LIVE, lib/sites-live.ts). Pure parts + the REAL proxy. No
// stored fixture: every comparison is between runs of THIS tree.
//   1. the invariant: the proxy matrix (864 responses: status + Location +
//      sha256 of every header) and the dashboard data matrix (11,808 rows:
//      menu tiles / hrefs / CTA / badges for tenant and admin view, the grant
//      rule, the trial decision, the legacy card, canAdd) are BYTE-IDENTICAL
//      with SITES_LIVE unset, garbage, "reception", and with the narrowing
//      FORCED OFF at its single reader (the test-only seam); and with vox /
//      leads / both live, the ONLY differences from the forced-off run of the
//      same SITES_LIVE are, row by row, the documented ones (the 308s on the
//      site's own paths and sign-up door, the tile / grant / trial / legacy /
//      canAdd removals): every row is compared to its expected value;
//   2. the 4 combinations, unit by unit; rule 9 (live without a host = not
//      live) and its daily alert; the door redirects; the off-only switch;
//   3. the 308s: path, query, locale (vox has no Hebrew: /he → /fr);
//   4. the source guard: ONE reader of SITES_LIVE, every consumer named, the
//      call path never asks, the seam is referenced from scripts/tests only and
//      refused / ignored in production.
// The one-time proof that this tree equals origin/main 223a880c byte for
// byte (the recorded fixture) is in the PR body, not in the test run.
// The existing-account test (session-config payload + the dispatcher's dial
// byte-identical before / after) is the DB suite
// scripts/tests/site11-reception-db.test.ts. Mock data only (example.com).
// Run with:  npx tsx scripts/tests/site11-reception-cleanup.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import type { Adapter, Fingerprint, NavInput } from "./lib/site11-reception-probe";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ROOT = path.resolve(__dirname, "..", "..");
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

  // ── 1. The run-time invariant (same tree) ─────────────────────────────
  const HOSTS = probe.PROBE_HOSTS;
  const withLive = (v: string | undefined) => (env: Env): Env => ({ ...env, SITES_LIVE: v });
  // The data envs carry no SITE_HOSTS: the live passes add it (rule 9: a live site needs a host).
  const withLiveHosts = (v: string | undefined) => (env: Env): Env => ({ ...env, SITES_LIVE: v, SITE_HOSTS: HOSTS });
  const forcedOff = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    live.__forceReceptionNarrowingOffForTests(true);
    try {
      return await fn();
    } finally {
      live.__forceReceptionNarrowingOffForTests(false);
    }
  };
  const same = <T>(a: T[], b: T[], label: string) => {
    assert.equal(a.length, b.length, `${label}: same rows`);
    for (let i = 0; i < a.length; i++) assert.deepEqual(a[i], b[i], `${label}: ${JSON.stringify((a[i] as { key?: string }).key)}`);
  };
  const pA = await probe.probeProxy(proxy, withLive(undefined));
  assert.equal(pA.length, 864, "the proxy matrix: 864 responses");
  same(await probe.probeProxy(proxy, withLive(" bogus ,voxx,,lead")), pA, "proxy: garbage == unset");
  same(await probe.probeProxy(proxy, withLive("reception")), pA, "proxy: reception == unset");
  same(await forcedOff(() => probe.probeProxy(proxy, withLive("vox"))), pA, "proxy: vox with the narrowing forced off == unset");
  const dA = probe.probeData(adapter, withLiveHosts(undefined));
  assert.equal(dA.length, 11808, "the data matrix: 11,808 rows");
  same(probe.probeData(adapter, withLiveHosts(" bogus ,voxx,,lead")), dA, "data: garbage == unset");
  same(probe.probeData(adapter, withLiveHosts("reception")), dA, "data: reception == unset");
  same(await forcedOff(() => probe.probeData(adapter, withLiveHosts("vox,leads"))), dA, "data: vox + leads with the narrowing forced off == unset");
  same(probe.probeData(adapter, (env) => ({ ...env, SITES_LIVE: "vox,leads" })), dA, "data: vox + leads WITHOUT a host (rule 9) == unset");
  console.log(`ok: 1a. ${pA.length} proxy responses + ${dA.length} data rows identical: unset == garbage == "reception" == narrowing forced off`);

  // The exact expected value of every row once `moved` is live, from its forced-off value.
  const MOVED_RE = /^(?:\/(fr|he|en))?\/(connect|sales)(\/[^?]*)?(\?.*)?$/;
  const SIGNUP_RE = /^(?:\/(fr|he|en))?\/signup\/?(\?.*)?$/;
  const origin = { connect: "https://vox.aitamara.example.com", sales: "https://leads.aitamara.example.com" } as const;
  const expectedProxy = (f: Fingerprint, moved: Set<string>): { status: number; location: string | null } | null => {
    // key = `${env} ${host}[ (relay)] ${path}`
    // The env JSON may hold spaces (" bogus ,…"): split after its closing brace.
    const cut = f.key.indexOf("} ") + 1;
    const envJson = f.key.slice(0, cut);
    const [host, ...rest] = f.key.slice(cut + 1).split(" ");
    const relay = rest[0] === "(relay)";
    const p = relay ? rest[1] : rest[0];
    if (!JSON.parse(envJson).SITE_HOSTS || host !== "aitamara.example.com" || relay) return null;
    const m = MOVED_RE.exec(p);
    if (m && moved.has(m[2])) {
      let locale = m[1];
      if (locale === "he" && m[2] === "connect") locale = "fr";
      const r = m[3] ?? "";
      return { status: 308, location: `${origin[m[2] as "connect" | "sales"]}${locale ? `/${locale}${r}` : r || "/"}${m[4] ?? ""}` };
    }
    const sg = SIGNUP_RE.exec(p);
    const door = sg ? new URLSearchParams(sg[2] ?? "").get("door") : null;
    if (sg && door && moved.has(door)) {
      let locale = sg[1];
      if (locale === "he" && door === "connect") locale = "fr";
      return { status: 308, location: `${origin[door as "connect" | "sales"]}${locale ? `/${locale}` : ""}/signup${sg[2] ?? ""}` };
    }
    return null;
  };
  const dropTile = (navJson: string, entry: string) => {
    const blocks = JSON.parse(navJson) as { id: string; items: { id: string; preview?: unknown }[] }[];
    blocks[0].items = blocks[0].items.filter((i) => !(i.id === entry && "preview" in i));
    return JSON.stringify(blocks);
  };
  const expectedData = (key: string, value: string, moved: Set<string>): string => {
    // key = `${kind} ${envJson} ${site} …`; the env JSON may hold spaces.
    const kind = key.slice(0, key.indexOf(" "));
    const [, ...rest] = key.slice(key.indexOf("} ") + 2).split(" ");
    let v = value;
    for (const offer of moved) {
      if (kind === "nav") v = dropTile(v, offer);
      else if (kind === "siteAllows" && rest[0] === offer) v = "false";
      else if (kind === "siteAllowsProducts" && rest[0].split("+").includes(offer)) v = "false";
      else if (kind === "trialStart" && rest[0] === offer) v = JSON.stringify({ ok: false, code: "wrong_site" });
      else if (kind === "legacy" && offer === "connect" && rest[0] !== "admin") v = "null";
      else if (kind === "canAdd" && offer === "connect" && rest[0] !== "admin") v = JSON.stringify({ ok: false, reason: "wrong_site" });
    }
    return v;
  };
  for (const [SITES_LIVE, movedList] of [
    ["vox", ["connect"]],
    ["leads", ["sales"]],
    ["vox,leads", ["connect", "sales"]],
  ] as const) {
    const moved = new Set<string>(movedList);
    const offP = await forcedOff(() => probe.probeProxy(proxy, withLive(SITES_LIVE)));
    const onP = await probe.probeProxy(proxy, withLive(SITES_LIVE));
    let changedP = 0;
    for (let i = 0; i < onP.length; i++) {
      const want = expectedProxy(offP[i], moved);
      if (want) {
        changedP++;
        assert.deepEqual({ status: onP[i].status, location: onP[i].location }, want, `${SITES_LIVE}: ${onP[i].key} → 308`);
        assert.notDeepEqual(offP[i].location, want.location, `${SITES_LIVE}: ${onP[i].key} was not already that redirect`);
      } else assert.deepEqual(onP[i], offP[i], `${SITES_LIVE}: ${onP[i].key} unchanged`);
    }
    const offD = await forcedOff(() => probe.probeData(adapter, withLiveHosts(SITES_LIVE)));
    const onD = probe.probeData(adapter, withLiveHosts(SITES_LIVE));
    let changedD = 0;
    for (let i = 0; i < onD.length; i++) {
      assert.equal(onD[i].key, offD[i].key);
      const want = expectedData(offD[i].key, offD[i].value, moved);
      if (want !== offD[i].value) changedD++;
      assert.equal(onD[i].value, want, `${SITES_LIVE}: ${onD[i].key}`);
    }
    assert.ok(changedP > 0 && changedD > 0, `${SITES_LIVE}: something moved`);
    console.log(`ok: 1b. ${SITES_LIVE} live: exactly ${changedP} proxy rows (308s on its paths + door) and ${changedD} data rows (the documented removals) differ from the forced-off run; every other row identical`);
  }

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
    const env: Env = { SITES_LIVE, SITE_HOSTS: probe.PROBE_HOSTS, CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "on" };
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

  // ── 2b. Rule 9, doors, the off-only switch, the seam ──────────────────
  {
    const alertMod = await import("../../lib/sites-live-alert");
    const signupMod = await import("../../lib/verification-limits/signup");
    const actionMod = await import("../../lib/auth/email-signup-action");
    // Rule 9: live but absent from SITE_HOSTS = NOT live (no narrowing without the 308).
    const NO_VOX = "reception=aitamara.example.com;leads=leads.aitamara.example.com";
    for (const hostsEnv of [undefined, "", NO_VOX, "garbage=x"]) {
      const env: Env = { SITES_LIVE: "vox", SITE_HOSTS: hostsEnv };
      assert.equal(live.movedOffReception("connect", env), false, `vox live, SITE_HOSTS=${String(hostsEnv)}: not moved`);
      assert.equal(offers.siteAllows("reception", "connect", env), true);
      assert.deepEqual(gates.movedEntries("reception", env), []);
      assert.equal(live.movedDoorSignupUrl("connect", "fr", "", env), null);
    }
    assert.deepEqual(live.halfConfiguredSites({ SITES_LIVE: "vox,leads", SITE_HOSTS: NO_VOX }), ["vox"]);
    assert.deepEqual(live.halfConfiguredSites({ SITES_LIVE: "vox,leads", SITE_HOSTS: undefined }), ["vox", "leads"]);
    assert.deepEqual(live.halfConfiguredSites({ SITES_LIVE: "vox,leads,reception", SITE_HOSTS: HOSTS }), []);
    assert.deepEqual(live.halfConfiguredSites({}), []);
    const sent: { key: string; dedupMs: number }[] = [];
    const fake = async (a: { key: string; dedupMs: number }) => {
      sent.push({ key: a.key, dedupMs: a.dedupMs });
      return true;
    };
    assert.deepEqual(await alertMod.reportHalfConfiguredSites({ SITES_LIVE: "vox,leads", SITE_HOSTS: NO_VOX }, fake), ["vox"]);
    assert.deepEqual(sent, [{ key: "sites_live_without_host:vox", dedupMs: 24 * 60 * 60 * 1000 }], "ONE alert, a per-site key, deduped a day");
    sent.length = 0;
    await alertMod.reportHalfConfiguredSites({ SITES_LIVE: "vox,leads", SITE_HOSTS: HOSTS }, fake);
    assert.deepEqual(sent, [], "fully configured: no alert");
    await alertMod.reportHalfConfiguredSites({ SITES_LIVE: "vox" }, async () => {
      throw new Error("sink down");
    }); // never throws
    console.log("ok: 2b. rule 9: a live site without a host is not live (no narrowing), alerted once a day per site");

    // Doors: every door × live combination.
    for (const [SITES_LIVE, moved] of COMBOS) {
      const env: Env = { SITES_LIVE, SITE_HOSTS: HOSTS };
      for (const [door, offer] of [["connect", "connect"], ["sales", "sales"], ["reception", null]] as const) {
        const isMoved = offer !== null && moved[offer];
        const url = live.movedDoorSignupUrl(door, "he", `?door=${door}&x=1`, env);
        const host = door === "connect" ? "vox" : "leads";
        assert.equal(url, isMoved ? `https://${host}.aitamara.example.com/${door === "connect" ? "fr" : "he"}/signup?door=${door}&x=1` : null, `${SITES_LIVE} door=${door}`);
        assert.equal(live.movedDoorSignupUrl(door, null, "", env), isMoved ? `https://${host}.aitamara.example.com/signup` : null);
        // The e-mail sign-up (the page's server action): no account, sent to that site.
        process.env.SITES_LIVE = SITES_LIVE ?? "";
        process.env.SITE_HOSTS = HOSTS;
        let provisioned = 0;
        const deps = {
          consume: async () => ({ ok: true }),
          site: async () => "reception",
          findUser: async () => null,
          hashPassword: async () => "hash",
          provision: async () => {
            provisioned++;
            return { id: "00000000-0000-4000-8000-0000000b1199" };
          },
          createCode: async () => ({ ok: true, code: "1234" }),
          send: async () => ({ ok: true }),
          log: async () => {},
        } as never;
        const out = await signupMod.signupWithEmail({ email: "door@example.com", password: "mock-password-1", locale: "en", ip: "203.0.113.9", door }, deps);
        if (isMoved) {
          assert.deepEqual(out, { ok: false, error: "door_moved", redirect: `https://${host}.aitamara.example.com/en/signup?door=${door}` }, `${SITES_LIVE} e-mail sign-up door=${door}`);
          assert.equal(provisioned, 0, "no account on reception");
          const fd = new FormData();
          fd.set("door", door);
          let to = "";
          await actionMod
            .emailSignupAction(fd, { locale: "en", ip: "203.0.113.9" }, {
              signup: async () => out as never,
              signIn: async () => assert.fail("no sign-in"),
              authErrorType: () => null,
              redirect: ((u: string) => {
                to = u;
                throw new Error("redirected");
              }) as never,
            })
            .catch(() => {});
          assert.equal(to, out.ok === false && "redirect" in out ? out.redirect : "", "the action follows the redirect");
        } else assert.notEqual((out as { error?: string }).error, "door_moved", `${SITES_LIVE} door=${door}: signs up here`);
        // The same door on the leads / vox site itself is never moved.
        const own = await signupMod.signupWithEmail(
          { email: "own@example.com", password: "mock-password-1", locale: "en", ip: "203.0.113.9", door },
          { ...(deps as object), site: async () => (door === "connect" ? "vox" : "leads") } as never,
        );
        assert.notEqual((own as { error?: string }).error, "door_moved");
      }
    }
    for (const k of ["SITES_LIVE", "SITE_HOSTS"]) delete process.env[k];
    console.log("ok: 2b. doors: door=connect / door=sales sign-ups go to vox / leads once live (e-mail sign-up: no account), reception's door never");

    // The off-only switch of the account-level agent.
    assert.equal(legacy.clientAgentOffOnly({ enabled: false }), true);
    for (const bad of [{ enabled: true }, { enabled: false, url: "https://x.example.com" }, { url: "https://x.example.com" }, { enabled: false, secret: null }, {}, null, "off", [false]]) {
      assert.equal(legacy.clientAgentOffOnly(bad), false, `not off-only: ${JSON.stringify(bad)}`);
    }

    // The seam: refused at set time in production, ignored by the reader in production.
    const prev = process.env.NODE_ENV;
    const envMut = process.env as Record<string, string | undefined>;
    envMut.NODE_ENV = "production";
    assert.throws(() => live.__forceReceptionNarrowingOffForTests(true), /test-only/, "production: setting the seam throws");
    envMut.NODE_ENV = prev;
    live.__forceReceptionNarrowingOffForTests(true);
    envMut.NODE_ENV = "production";
    assert.equal(live.movedOffReception("connect", { SITES_LIVE: "vox", SITE_HOSTS: HOSTS }), true, "production: the reader ignores a set seam");
    envMut.NODE_ENV = prev;
    assert.equal(live.movedOffReception("connect", { SITES_LIVE: "vox", SITE_HOSTS: HOSTS }), false, "tests: the seam forces it off");
    live.__forceReceptionNarrowingOffForTests(false);
    assert.equal(live.movedOffReception("connect", { SITES_LIVE: "vox", SITE_HOSTS: HOSTS }), true);
    console.log("ok: 2b. off-only switch; the seam throws when set in production and is ignored there");
  }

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
  const DOORS: [string, "connect" | "sales" | null, string][] = [
    ["/fr/signup?door=connect", "connect", "https://vox.aitamara.example.com/fr/signup?door=connect"],
    ["/he/signup?door=connect&plan=x", "connect", "https://vox.aitamara.example.com/fr/signup?door=connect&plan=x"],
    ["/signup?door=connect", "connect", "https://vox.aitamara.example.com/signup?door=connect"],
    ["/en/signup?door=sales", "sales", "https://leads.aitamara.example.com/en/signup?door=sales"],
    ["/he/signup/?door=sales", "sales", "https://leads.aitamara.example.com/he/signup?door=sales"],
    ["/signup?door=sales&x=1", "sales", "https://leads.aitamara.example.com/signup?door=sales&x=1"],
    ["/fr/signup?door=reception", null, ""],
    ["/fr/signup", null, ""],
  ];
  for (const [SITES_LIVE, moved] of COMBOS) {
    setLive(SITES_LIVE);
    for (const [p, offer, want] of DOORS) {
      for (const method of ["GET", "POST"]) {
        const res = await proxy(new NextRequest(`http://localhost:8080${p}`, { method, headers: { host: "aitamara.example.com", "accept-language": "fr" } }));
        if (offer && moved[offer]) {
          assert.equal(res.status, 308, `${SITES_LIVE} ${method} ${p}: 308`);
          assert.equal(res.headers.get("location"), want, `${SITES_LIVE} ${method} ${p} → ${want}`);
        } else assert.notEqual(res.status, 308, `${SITES_LIVE} ${method} ${p}: reception's sign-up`);
      }
      // The door on the vox / leads hosts themselves is theirs: never moved.
      const own = await call(p, offer === "sales" ? "leads.aitamara.example.com" : "vox.aitamara.example.com");
      assert.ok(!(own.headers.get("location") ?? "").startsWith("https://aitamara.example.com"), `${p} on its own site`);
    }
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
  // A read = a property access (env.SITES_LIVE, process.env.SITES_LIVE, ["SITES_LIVE"]); messages may name it.
  const readers = files.filter((f) => /\.SITES_LIVE\b|\[\s*["'`]SITES_LIVE["'`]\s*\]/.test(strip(read(f))));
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
  assert.match(write, /createConnector\([^)]*\): Promise<WriteOutcome> \{\s*const wrongSite = await siteRefusal\(a\.userId, null\);\s*if \(wrongSite\) return wrongSite;\s*const notOwned = await connectRefusal\(a\.userId\);\s*if \(notOwned\) return notOwned;\s*const unsafe/, "create: wrong_site first, then connect_not_owned, then the URL check");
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
  assert.doesNotMatch(read("lib/sites-live.ts"), /^import (?!\{ isSite, parseSiteHosts, siteOrigin, type Site \} from "\.\/sites";)/m, "sites-live imports lib/sites.ts only");
  // The seam: referenced from scripts/tests only (its definition aside), never an env var.
  for (const f of files) {
    if (f === "lib/sites-live.ts") continue;
    assert.doesNotMatch(read(f), /__forceReceptionNarrowingOffForTests|narrowingForcedOff/, `${f}: never references the test-only seam`);
  }
  const seamSrc = strip(read("lib/sites-live.ts"));
  assert.match(seamSrc, /if \(process\.env\.NODE_ENV === "production"\) \{\s*throw new Error/, "the setter throws in production");
  assert.match(seamSrc, /if \(narrowingForcedOff && process\.env\.NODE_ENV !== "production"\) return new Set\(\);/, "the reader ignores it in production");
  assert.deepEqual(seamSrc.match(/narrowingForcedOff = [^;]*;/g), ["narrowingForcedOff = false;", "narrowingForcedOff = off;"], "declared off, set only from the setter's argument");
  // Every door entry point asks the rule.
  for (const [f, re] of Object.entries({
    "proxy.ts": /movedDoorSignupUrl\(request\.nextUrl\.searchParams\.get\("door"\), signup\[1\], search\)/,
    "lib/verification-limits/signup.ts": /if \(moved\) return \{ ok: false, error: "door_moved", redirect: moved \};/,
    "lib/auth/email-signup-action.ts": /outcome\.error === "door_moved"\) return deps\.redirect\(outcome\.redirect\)/,
    "app/[locale]/signup/page.tsx": /movedDoorSignupUrl\(door, locale, `\?door=\$\{door\}`\)[\s\S]*movedDoorSignupUrl\(door, locale, `\?door=\$\{door\}`\)/,
    "lib/auth/google-sign-in.ts": /if \(movedDoor\) return movedDoor;\s*const plan = /,
    "app/api/dashboard/outbound-agents/route.ts": /const wrongSite = await newCampaignSiteRefusal\(r\.userId\);\s*if \(wrongSite\) return wrongSite;/,
    "app/api/dashboard/tools/route.ts": /!legacyCardOffered\(account\) && !clientAgentOffOnly\(ca\)/,
    "lib/product-gates.ts": /void reportHalfConfiguredSites\(\);/,
  })) assert.match(strip(read(f)), re, `${f} asks the SITE11 rule`);
  console.log("ok: 4. source guard: one SITES_LIVE reader, every consumer, the call path never asks");

  console.log("ALL SITE11 TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
