// SITE10, the leads site (sales only): the pure rules and the handlers that
// run without a database, driven through their REAL code paths:
//   1. sitesLive / siteOpen: leads is open ONLY when SITES_LIVE names it;
//      reception and vox are open whatever it says;
//   2. sign-up on a closed leads site: the e-mail sign-up handler answers
//      site_closed BEFORE any lookup, hash or write; Google refuses before
//      any lookup; provisionTenant throws before any insert; an open site
//      calls through;
//   3. the campaigns access (lib/campaigns/leads-access.ts): only a leads
//      account holding sales, while leads is live; never reception / vox
//      whatever their products;
//   4. the menu: a leads account's nav holds ONLY the sales family (+ billing,
//      settings), never a reception or Connect tile; reception / vox menus
//      unchanged; the sales gate is on for a leads account holding sales in
//      off / dry too (the workspace is real, nothing dials);
//   5. the leads order: the sales base at the catalogue's values (the VP's
//      149 € / 400 min, add-on 99 €; 549 ₪ / 250 min, ALREADY in the
//      catalogue: not duplicated), purchasable only with CAMPAIGN_DISPATCH=on,
//      else 409 sales_not_open; its plan key;
//   6. the sales TRIAL is also behind the dispatch gate (the trial POST's
//      decision: product_unavailable unless CAMPAIGN_DISPATCH=on);
//   7. the onboarding: the leads short path (no purchase), and the number
//      rules (admin number + connector claim refused for leads);
//   8. the leads sales trial cap: a leads account on its sign-up trial is
//      capped by its sales trial row although its record holds sales;
//   9. ONE trial rule per site (lib/trial.ts SITE_TRIAL_RULES): leads = the
//      sales trial only (7 days OR 30 outbound minutes, whichever first, both
//      orders), never the 14-day account trial; reception and vox unchanged;
//      every figure derived from the trial modules' constants.
// Mock data only (example.com).
// Run with:  npx tsx scripts/tests/site10-leads.test.ts

import assert from "node:assert/strict";

async function main() {
  const { sitesLive, siteOpen, SiteClosedError } = await import("../../lib/sites-live");
  const { leadsCampaignsAccess } = await import("../../lib/campaigns/leads-access");
  const { menuFor, productGates } = await import("../../lib/product-gates");
  const { navBlocks, LEADS_NAV } = await import("../../lib/dashboard-nav");
  const { DEFAULT_PRODUCT_CATALOGUE } = await import("../../lib/product-catalogue");
  const { parseLeadsOrderSelection, parseOrderSelection, LEADS_SALES_PLAN_KEY, SALES_NOT_OPEN, planKeyForBase } = await import("../../lib/order-lines");
  const { trialStartDecision } = await import("../../lib/product-trial-decision");
  const { TRIAL_CAPS_ENFORCED } = await import("../../lib/product-trial-caps");
  const { TRIAL_PLAN_KEY } = await import("../../lib/plans");
  const { onboardingPageFor, onboardingProvisionFor, onboardingPurchaseRefused, leadsOnboardingBody, LEADS_ONBOARDING_NEXT } = await import("../../lib/onboarding-site");
  const { adminNumberAssignRefused, numberRouteRefused } = await import("../../lib/admin/account-site-rules");
  const { leadsOnSignupTrial } = await import("../../lib/campaigns/sales-trial-gate");
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { googleSignIn } = await import("../../lib/auth/google-sign-in");
  const { provisionTenant, signupProductsFor } = await import("../../lib/auth/provision-tenant");
  const { siteBrand } = await import("../../lib/site-email");

  // ── 1. SITES_LIVE ─────────────────────────────────────────────────────
  for (const [raw, leads] of [
    [undefined, false], ["", false], ["vox", false], ["reception,vox", false], ["lead", false], ["leadsx", false], ["bogus,,", false],
    ["leads", true], [" Leads ", true], ["vox,leads", true], ["LEADS,bogus", true],
  ] as const) {
    assert.equal(siteOpen("leads", { SITES_LIVE: raw }), leads, `SITES_LIVE=${String(raw)}: leads open = ${leads}`);
    assert.equal(sitesLive(raw).has("leads"), leads);
    assert.equal(siteOpen("reception", { SITES_LIVE: raw }), true, "reception always open");
    assert.equal(siteOpen("vox", { SITES_LIVE: raw }), true, "vox always open (today)");
  }
  console.log("ok: 1. leads open only when SITES_LIVE names it; reception / vox always");

  // ── 2. Sign-up on a closed leads site ────────────────────────────────
  const prevLive = process.env.SITES_LIVE;
  delete process.env.SITES_LIVE;
  const calls: string[] = [];
  const deps = (site: "reception" | "leads" | "vox") => ({
    consume: async () => ({ ok: true as const }),
    site: async () => site,
    findUser: async () => {
      calls.push("findUser");
      return null;
    },
    hashPassword: async () => {
      calls.push("hash");
      return "mock-hash";
    },
    provision: async () => {
      calls.push("provision");
      return { id: "00000000-0000-4000-8000-000000000001" };
    },
    createCode: async () => ({ ok: false, reason: "mock" }),
    send: async () => ({ ok: true }),
    log: async () => {},
    defer: () => true,
    // Every site can send its e-mails here (the sender check has its own suite).
    senderReady: () => true,
  });
  const input = { email: "owner@leads.example.com", password: "mock-password-123", locale: "fr", ip: "203.0.113.1" };
  assert.deepEqual(await signupWithEmail(input, deps("leads") as never), { ok: false, error: "site_closed" }, "leads closed: site_closed");
  assert.deepEqual(calls, [], "leads closed: no lookup, no hash, no account");
  for (const site of ["reception", "vox"] as const) {
    calls.length = 0;
    const r = await signupWithEmail(input, deps(site) as never);
    assert.equal(r.ok, true, `${site}: sign-up as today`);
    assert.deepEqual(calls, ["hash", "findUser", "provision"]);
  }
  process.env.SITES_LIVE = "leads";
  calls.length = 0;
  assert.equal((await signupWithEmail(input, deps("leads") as never)).ok, true, "leads live: the sign-up goes through");
  assert.deepEqual(calls, ["hash", "findUser", "provision"]);
  delete process.env.SITES_LIVE;
  // Google: refused before any lookup (no DATABASE_URL here: a lookup would throw).
  const jar = { get: () => undefined, delete: () => undefined };
  const google = { account: { provider: "google" }, profile: { email: "owner@leads.example.com", name: "Owner" } };
  assert.equal(await googleSignIn(google, jar, { site: async () => "leads" }), false, "Google on closed leads: refused");
  // provisionTenant: thrown before any insert (a DB call would throw another error).
  await assert.rejects(
    provisionTenant({ email: "x@leads.example.com", displayName: "", plan: TRIAL_PLAN_KEY, locale: "fr", emailVerified: false, passwordHash: "h", site: "leads" }, { env: {} }),
    (e: unknown) => e instanceof SiteClosedError && e.site === "leads",
  );
  if (prevLive === undefined) delete process.env.SITES_LIVE;
  else process.env.SITES_LIVE = prevLive;
  // L1: the sales record for leads; reception / vox unchanged.
  assert.deepEqual(signupProductsFor("leads"), { base: "sales", addons: [] });
  assert.deepEqual(signupProductsFor("reception"), { base: "reception_multi", addons: [] });
  assert.deepEqual(signupProductsFor("vox"), { base: "connect", addons: [] });
  assert.equal(siteBrand("leads"), "Leads Tamara", "the provisional brand, from its one constant");
  console.log("ok: 2. closed leads: e-mail sign-up site_closed (nothing looked up), Google refused, provisionTenant throws; L1 records");

  // ── 3. The campaigns access ──────────────────────────────────────────
  const LIVE = { SITES_LIVE: "leads" };
  for (const site of ["reception", "vox", null, undefined, "", "other"]) {
    for (const entries of [[], ["sales"], ["reception", "sales", "connect"]]) {
      assert.equal(leadsCampaignsAccess({ site, entries }, LIVE), false, `${String(site)} ${entries}: never opened here`);
    }
  }
  assert.equal(leadsCampaignsAccess({ site: "leads", entries: ["sales"] }, LIVE), true, "leads holding sales: opened");
  assert.equal(leadsCampaignsAccess({ site: "leads", entries: [] }, LIVE), false, "leads without sales: closed");
  assert.equal(leadsCampaignsAccess({ site: "leads", entries: ["reception"] }, LIVE), false);
  assert.equal(leadsCampaignsAccess({ site: "leads", entries: ["sales"] }, {}), false, "leads not live: closed");
  assert.equal(leadsCampaignsAccess({ site: "leads", entries: ["sales"] }, { SITES_LIVE: "vox" }), false);
  console.log("ok: 3. campaigns access: only a leads account holding sales while leads is live");

  // ── 4. The menu ──────────────────────────────────────────────────────
  const ids = (blocks: ReturnType<typeof navBlocks>) => blocks.map((b) => `${b.id}:${b.items.map((i) => i.id).join(",")}`);
  for (const mode of ["off", "dry", "on"]) {
    const env = { CAMPAIGN_DISPATCH: mode, SITES_LIVE: "leads" };
    const leadsMenu = menuFor({ entries: ["sales"] }, "user", null, env, "leads");
    assert.deepEqual(leadsMenu.sales, { state: "owned" }, `${mode}: a leads account holding sales owns its workspace`);
    const nav = navBlocks("sales", leadsMenu, null, undefined, "leads");
    assert.deepEqual(ids(nav), ["products:sales", "shared:billing,settings"], `${mode}: leads nav = sales family only`);
    for (const item of nav.flatMap((b) => b.items)) {
      assert.ok(!["reception", "connect", "myAgent", "calls", "clients"].includes(item.id), `leads nav: no ${item.id} tile`);
      assert.ok(!item.href.includes("/reception") && !item.href.endsWith("/agent"), `leads nav: no reception / Connect link (${item.href})`);
    }
    // Admin view of a leads tenant: same family (settings has no admin page).
    assert.deepEqual(ids(navBlocks(null, leadsMenu, "00000000-0000-4000-8000-0000000000aa", undefined, "leads")), ["products:sales", "shared:billing"]);
    // Leads without sales: the preview, still sales only.
    const bare = menuFor({ entries: [] }, "user", null, env, "leads");
    assert.equal(bare.sales.state, "preview");
    assert.deepEqual(ids(navBlocks(null, bare, null, undefined, "leads")), ["products:sales", "shared:billing,settings"]);
    // Reception / vox: unchanged (the site argument changes nothing for them).
    for (const site of ["reception", "vox", undefined, null]) {
      for (const entries of [["sales"], ["reception", "sales"], ["connect"]] as const) {
        assert.deepEqual(menuFor({ entries: [...entries] }, "user", null, env, site), menuFor({ entries: [...entries] }, "user", null, env), `${String(site)}: menu unchanged`);
        assert.deepEqual(productGates(false, null, env, site === undefined ? undefined : { site, entries: [...entries] }), productGates(false, null, env), "gates unchanged");
      }
      const full = menuFor({ entries: ["reception"] }, "user", null, env);
      assert.deepEqual(navBlocks("reception", full, null, undefined, site), navBlocks("reception", full, null, undefined), `${String(site)}: nav unchanged`);
    }
  }
  assert.deepEqual([...LEADS_NAV.products], ["sales"]);
  // Reception plans stay forced off: a reception account holding sales still gets no sales gate in dispatch on.
  assert.equal(productGates(false, { outbound_campaigns: false }, { CAMPAIGN_DISPATCH: "on", SITES_LIVE: "leads" }, { site: "reception", entries: ["sales"] }).sales, false);
  console.log("ok: 4. leads nav = sales + billing + settings only; reception / vox menus unchanged; leads workspace owned in off / dry / on");

  // ── 5. The leads order ───────────────────────────────────────────────
  assert.deepEqual(DEFAULT_PRODUCT_CATALOGUE.sales.EUR, { monthly: 149, annual: 1490, addonMonthly: 99, addonAnnual: 990, minutes: 400, overagePerMin: 0.39 }, "VP's EUR values, already in the catalogue");
  assert.equal(DEFAULT_PRODUCT_CATALOGUE.sales.ILS.monthly, 549, "549 ₪");
  assert.equal(DEFAULT_PRODUCT_CATALOGUE.sales.ILS.minutes, 250, "250 min");
  for (const mode of [undefined, "off", "dry", "DRY", "bogus"]) {
    assert.deepEqual(parseLeadsOrderSelection({ base: "sales", addons: [] }, { CAMPAIGN_DISPATCH: mode }), { ok: false, status: 409, error: SALES_NOT_OPEN }, `${String(mode)}: sales_not_open`);
  }
  assert.equal(SALES_NOT_OPEN, "sales_not_open");
  assert.deepEqual(parseLeadsOrderSelection({ base: "sales", addons: [] }, { CAMPAIGN_DISPATCH: "on" }), { ok: true, selection: { base: "sales", addons: [] } });
  assert.equal(parseLeadsOrderSelection({ base: "reception", addons: [] }, { CAMPAIGN_DISPATCH: "on" }).ok, false, "leads: the sales base only");
  assert.equal(parseLeadsOrderSelection({ base: "sales", addons: ["connect"] }, { CAMPAIGN_DISPATCH: "on" }).ok, false, "leads: no add-on");
  assert.equal(LEADS_SALES_PLAN_KEY, TRIAL_PLAN_KEY, "the plan key a leads account already holds from sign-up");
  // Reception: a sales BASE stays refused (sales is an add-on there), whatever the flags.
  assert.equal(planKeyForBase("sales"), null);
  assert.deepEqual(parseOrderSelection({ base: "sales", addons: [] }, { CAMPAIGN_DISPATCH: "on", CLIENT_AGENT: "all" }), { ok: false, status: 409, error: "product_unavailable" });
  console.log("ok: 5. the sales base (149 € / 400 min, 99 € add-on, 549 ₪ / 250 min, already in the catalogue): leads only, CAMPAIGN_DISPATCH=on only, else sales_not_open");

  // ── 6. The sales TRIAL is behind the dispatch gate too ───────────────
  const leadsAccount = { subscriptionPlan: TRIAL_PLAN_KEY, subscriptionStatus: "trialing", products: { base: "reception_multi", addons: [] }, trialledProducts: [], site: "leads" };
  for (const mode of [undefined, "off", "dry"]) {
    assert.deepEqual(trialStartDecision("sales", leadsAccount, { CAMPAIGN_DISPATCH: mode }, TRIAL_CAPS_ENFORCED), { ok: false, code: "product_unavailable" }, `${String(mode)}: the sales trial is not startable`);
  }
  assert.deepEqual(trialStartDecision("sales", leadsAccount, { CAMPAIGN_DISPATCH: "on" }, TRIAL_CAPS_ENFORCED), { ok: true }, "on: startable");
  console.log("ok: 6. the sales trial start is behind CAMPAIGN_DISPATCH=on (off / dry: product_unavailable)");

  // ── 7. Onboarding + number rules ─────────────────────────────────────
  assert.equal(onboardingPageFor("leads"), "leads");
  assert.equal(onboardingProvisionFor("leads"), "leads");
  assert.equal(onboardingProvisionFor("vox"), "refused");
  for (const s of ["reception", null, undefined, "", "other"]) assert.equal(onboardingProvisionFor(s), "purchase");
  assert.equal(onboardingPurchaseRefused("leads"), true, "leads never buys at onboarding");
  assert.deepEqual(leadsOnboardingBody(), { ok: true, site: "leads", phoneNumber: null, next: LEADS_ONBOARDING_NEXT });
  assert.equal(LEADS_ONBOARDING_NEXT, "/dashboard/sales");
  assert.equal(adminNumberAssignRefused("leads"), true, "admin number: leads refused (409 wrong_site)");
  assert.equal(numberRouteRefused("leads"), true);
  for (const s of ["reception", "vox", null, undefined]) assert.equal(numberRouteRefused(s), false, `${String(s)}: the connector claim as today`);
  console.log("ok: 7. leads onboarding = short path (no number); admin number + connector claim refused for leads");

  // ── 8. The leads sign-up trial is capped by its sales trial row ──────
  assert.equal(leadsOnSignupTrial({ site: "leads", subscriptionStatus: "trialing" }), true);
  assert.equal(leadsOnSignupTrial({ site: "leads", subscriptionStatus: "trial_paused" }), true);
  assert.equal(leadsOnSignupTrial({ site: "leads", subscriptionStatus: "active" }), false, "paid: the record decides");
  for (const s of ["reception", "vox", null]) assert.equal(leadsOnSignupTrial({ site: s, subscriptionStatus: "trialing" }), false, `${String(s)}: unchanged`);
  console.log("ok: 8. a leads account on its sign-up trial is capped by its sales trial; reception / vox unchanged");

  // ── 9. One trial rule per site ───────────────────────────────────────
  {
    const T = await import("../../lib/trial");
    const { productTrialTerms } = await import("../../lib/product-trials");
    const { TRIAL_COPY_VALUES } = await import("../../lib/trial-copy");
    const { salesTrialRefusal } = await import("../../lib/campaigns/sales-trial-cap");
    const { signupNotice } = await import("../../lib/auth/provision-tenant");
    assert.deepEqual(T.SITE_TRIAL_RULES, { reception: { kind: "account" }, vox: { kind: "account" }, leads: { kind: "product", product: "sales" } });
    assert.deepEqual([...T.SITES_WITHOUT_ACCOUNT_TRIAL], ["leads"]);
    assert.equal(T.accountTrialApplies("leads"), false, "leads: no account trial");
    for (const s of ["reception", "vox", null, undefined, "", "other"]) assert.equal(T.accountTrialApplies(s), true, `${String(s)}: the account trial as today`);
    // The leads terms ARE the sales trial's (one source), the VP's 7 days / 30 minutes.
    assert.deepEqual(T.siteTrialTerms("leads"), productTrialTerms("sales"));
    assert.deepEqual(T.siteTrialTerms("leads"), { days: 7, minutes: 30 });
    // Reception and vox: the account trial's constants, the copy's values.
    for (const s of ["reception", "vox"]) assert.deepEqual(T.siteTrialTerms(s), TRIAL_COPY_VALUES);
    const from = new Date("2026-11-30T10:00:00Z");
    assert.equal(T.signupTrialEndsAt("leads", from).toISOString(), "2026-12-07T10:00:00.000Z", "leads: users.trial_ends_at = the sales trial's end (7 d)");
    for (const s of ["reception", "vox"] as const) assert.equal(T.signupTrialEndsAt(s, from).getTime(), T.computeTrialEndsAt(from).getTime(), `${s}: the 14-day account trial, unchanged`);
    // The sign-up trial gate (the 100-min account cap) never applies to leads.
    assert.equal(T.signupTrialGateApplies({ subscriptionStatus: "trialing", role: "user", site: "leads" }), false);
    for (const site of ["reception", "vox", undefined]) assert.equal(T.signupTrialGateApplies({ subscriptionStatus: "trialing", role: "user", site }), true);
    // The founder notice: reception byte-identical to before; leads derived.
    const n = { email: "a@example.com", displayName: "Co", plan: "premium", locale: "fr", trialEndsAt: from };
    assert.equal(signupNotice(n), "Co <a@example.com>\nPlan: premium · language: fr\nTrial ends: 2026-11-30 (14 days / 100 min)\nCall them within 48 h.");
    assert.equal(signupNotice({ ...n, site: "vox" }), signupNotice(n));
    assert.match(signupNotice({ ...n, site: "leads" }), /\(7 days \/ 30 min\)/);
    // 7 days OR 30 minutes, whichever first, both orders (the dispatcher's cap).
    const DAY = 24 * 3600_000;
    const trial = { startedAt: from, endsAt: T.signupTrialEndsAt("leads", from), minutesIncluded: productTrialTerms("sales").minutes };
    const at = (d: number) => new Date(from.getTime() + d * DAY);
    const cap = (now: Date, usedSeconds: number) => salesTrialRefusal({ salesEntitledWithoutTrial: false, trial, usedSeconds, now });
    assert.equal(cap(at(1), 29 * 60), null, "day 1, 29 min: still on");
    assert.equal(cap(at(1), 30 * 60), "sales_trial_minutes_used", "minutes first: ends at 30 min on day 1");
    assert.equal(cap(at(6.9), 5 * 60), null, "day 6.9, 5 min: still on");
    assert.equal(cap(at(7), 5 * 60), "sales_trial_ended", "time first: ends at 7 days with 5 min used");
    assert.equal(cap(at(8), 31 * 60), "sales_trial_ended", "both up: ended");
  }
  console.log("ok: 9. one trial rule per site: leads = sales trial only (7 d OR 30 min, both orders), no 14-day account trial; reception / vox unchanged");

  console.log("ALL SITE10 LEADS TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
