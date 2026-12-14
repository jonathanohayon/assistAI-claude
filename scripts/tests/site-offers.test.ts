// One product family per site (lib/site-offers.ts) and the site-aware early
// sender check (lib/site-email.ts siteSenderReady). Pure parts, the two send
// handlers with fakes, and the source guards. The DB parts (every route,
// tenant and admin, zero side effects) are in
// scripts/tests/vox-connect-only-db.test.ts. Mock data only.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { NextRequest } from "next/server";

import { adminDemoAccountRefused, adminNumberAssignRefused } from "../../lib/admin/account-site-rules";
import { handleEmailTest, type EmailTestDeps } from "../../lib/email-test/handler";
import { TRIAL_CAPS_ENFORCED } from "../../lib/product-trial-caps";
import { trialStartDecision } from "../../lib/product-trial-decision";
import { PRODUCTS, type Product } from "../../lib/product-values";
import { handleSendRecapEmailCode, type RecapEmailCodeDeps } from "../../lib/recap-email-code/handler";
import { siteEmailDeps, siteSenderReady } from "../../lib/site-email";
import {
  GRANT_PATHS_USING_SITE_RULE,
  SITE_OFFERS,
  WRONG_SITE,
  offerOfPlan,
  offerOfProduct,
  siteAllows,
  siteAllowsProducts,
} from "../../lib/site-offers";
import { SITES, type Site } from "../../lib/sites";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
// Line comments only (the paths in comments hold "/*").
const strip = (s: string) => s.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "").replace(/\s\/\/.*$/gm, "");

async function main() {
  // ── 1. The table ──────────────────────────────────────────────────────
  assert.deepEqual(
    { ...SITE_OFFERS },
    { reception: ["reception", "sales", "connect"], leads: ["sales"], vox: ["connect"] },
    "one product family per site; reception: everything today, narrowed at SITE11",
  );
  assert.deepEqual(WRONG_SITE, { error: "wrong_site" });
  const allowed = (site: string | null | undefined) => (["reception", "sales", "connect"] as const).filter((o) => siteAllows(site, o));
  assert.deepEqual(allowed("vox"), ["connect"]);
  assert.deepEqual(allowed("leads"), ["sales"]);
  assert.deepEqual(allowed("reception"), ["reception", "sales", "connect"]);
  for (const raw of [null, undefined, "", "VOX", "evil"]) {
    assert.deepEqual(allowed(raw), ["reception", "sales", "connect"], `unknown site ${JSON.stringify(raw)} reads as reception`);
  }
  assert.deepEqual(PRODUCTS.map(offerOfProduct), ["reception", "reception", "sales", "connect"]);
  for (const plan of ["whatsapp", "global", "premium", "permanence", "essential"]) assert.equal(offerOfPlan(plan), "reception", plan);
  assert.equal(siteAllowsProducts("vox", ["connect"]), true);
  assert.equal(siteAllowsProducts("vox", ["reception", "connect"]), false);
  assert.equal(siteAllowsProducts("vox", ["reception_multi"]), false);
  assert.equal(siteAllowsProducts("leads", ["sales"]), true);
  assert.equal(siteAllowsProducts("leads", ["reception", "sales"]), false);
  assert.equal(siteAllowsProducts("leads", ["connect"]), false);
  console.log("ok: 1. the table (vox = Connect, leads = sales, reception = everything)");

  // ── 2. Reception while SITES_LIVE names neither vox nor leads ──────────
  // SITE11 narrows reception per live sister site (the 4 combinations are in
  // scripts/tests/site11-reception-cleanup.test.ts). With the switch unset a
  // reception account may still be given Connect and sales, as before.
  assert.equal(process.env.SITES_LIVE, undefined, "this file runs with SITES_LIVE unset");
  assert.equal(siteAllows("reception", "connect"), true, "SITES_LIVE unset: reception may still be given Connect");
  assert.equal(siteAllows("reception", "sales"), true, "SITES_LIVE unset: reception may still be given sales");
  assert.equal(siteAllowsProducts("reception", ["reception", "connect", "sales"]), true);
  const H = "reception=aitamara.example.com;leads=leads.example.com;vox=vox.example.com";
  assert.equal(siteAllows("reception", "connect", { SITES_LIVE: "vox", SITE_HOSTS: H }), false, "vox live: reception is no longer given Connect");
  assert.equal(siteAllows("reception", "sales", { SITES_LIVE: "leads", SITE_HOSTS: H }), false, "leads live: reception is no longer given sales");
  assert.equal(siteAllows("reception", "connect", { SITES_LIVE: "vox" }), true, "vox live without a host (rule 9): not live");
  console.log("ok: 2. reception keeps Connect + sales while SITES_LIVE is unset; each goes with its live site");

  // ── 3. The trial decision (tenant + admin POST, and `startable`) ─────
  const on = { CAMPAIGN_DISPATCH: "on", CLIENT_AGENT: "all" };
  const everyCap = Object.fromEntries(PRODUCTS.map((p) => [p, true])) as Record<Product, boolean>;
  const account = (site: string | null | undefined) => ({
    subscriptionPlan: "global",
    subscriptionStatus: "trialing",
    products: { base: site === "vox" ? "connect" : "reception", addons: [] },
    trialledProducts: [],
    site,
  });
  for (const [site, product, want] of [
    ["vox", "reception", "wrong_site"],
    ["vox", "reception_multi", "wrong_site"],
    ["vox", "sales", "wrong_site"],
    ["leads", "reception", "wrong_site"],
    ["leads", "connect", "wrong_site"],
    ["leads", "sales", "ok"],
    ["reception", "sales", "ok"],
    // SITE11: pinned, reception may still trial Connect.
    ["reception", "connect", "ok"],
  ] as const) {
    const d = trialStartDecision(product, account(site), on, everyCap);
    assert.equal(d.ok ? "ok" : d.code, want, `${site} × ${product}`);
  }
  // wrong_site is asked first, before the flags: a vox reception trial is
  // wrong_site even with every flag off.
  const off = trialStartDecision("reception", account("vox"), {}, TRIAL_CAPS_ENFORCED);
  assert.deepEqual(off, { ok: false, code: "wrong_site" });
  // No site on the account (today's callers before this change) = reception.
  const noSite: Partial<ReturnType<typeof account>> = account("reception");
  delete noSite.site;
  assert.deepEqual(trialStartDecision("sales", noSite as Parameters<typeof trialStartDecision>[1], on, everyCap), { ok: true });
  // A vox Connect trial is not refused by the rule (the flags / caps decide).
  const voxConnect = trialStartDecision("connect", account("vox"), {}, TRIAL_CAPS_ENFORCED);
  assert.notEqual(voxConnect.ok ? "ok" : voxConnect.code, "wrong_site");
  console.log("ok: 3. trial decision: vox / leads refused wrong_site first, leads sales + reception connect allowed");

  // ── 4. SITE8's admin rules ask the same rule, same answers ───────────
  for (const s of SITES) {
    assert.equal(adminNumberAssignRefused(s), s !== "reception", `number ${s}`);
    assert.equal(adminDemoAccountRefused(s), s !== "reception", `demo ${s}`);
  }
  assert.equal(adminNumberAssignRefused(null), false);
  assert.equal(adminDemoAccountRefused("evil"), false);
  console.log("ok: 4. SITE8 admin number / demo rules unchanged, through siteAllows");

  // ── 5. The site-aware early sender check ─────────────────────────────
  const alerts: string[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  siteEmailDeps.log = () => {};
  const FULL = {
    EMAIL_FROM: "Reception <r@reception.example.com>",
    EMAIL_FROM_VOX: "Vox <v@vox.example.com>",
    EMAIL_FROM_LEADS: "Leads <l@leads.example.com>",
  };
  const without = (k: keyof typeof FULL) => ({ ...FULL, [k]: "  " });
  for (const s of SITES) assert.equal(await siteSenderReady(s, "t", FULL), true, `${s} set`);
  assert.equal(await siteSenderReady("reception", "t", without("EMAIL_FROM")), false);
  assert.equal(await siteSenderReady("vox", "t", without("EMAIL_FROM_VOX")), false);
  assert.equal(await siteSenderReady("leads", "t", without("EMAIL_FROM_LEADS")), false);
  // Each site reads ITS sender only (never reception's for vox / leads).
  assert.equal(await siteSenderReady("vox", "t", without("EMAIL_FROM")), true);
  assert.equal(await siteSenderReady("reception", "t", without("EMAIL_FROM_VOX")), true);
  assert.deepEqual(alerts, ["site4_email_sender_missing:vox", "site4_email_sender_missing:leads"], "one site alert per vox / leads refusal; reception unchanged (none)");

  // The two send handlers, fakes only: 503 not_configured BEFORE any work.
  const req = (p: string, body?: unknown) =>
    new NextRequest(`http://localhost${p}`, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
  for (const site of SITES) {
    for (const env of [FULL, without(site === "reception" ? "EMAIL_FROM" : site === "vox" ? "EMAIL_FROM_VOX" : "EMAIL_FROM_LEADS")]) {
      const set = env === FULL;
      const work: string[] = [];
      const testDeps: EmailTestDeps = {
        resolveTarget: async () => ({ userId: "u1" }),
        siteOf: async () => site,
        senderConfigured: (s: Site) => siteSenderReady(s, "notification_test", env),
        loadAccount: async () => {
          work.push("load");
          return { loginEmail: "owner@example.com", ownerRecapEmail: "", displayName: null, site };
        },
        claim: async () => {
          work.push("claim");
          return { ok: true };
        },
        send: async () => {
          work.push("send");
          return { ok: true, id: "mock" };
        },
        log: async () => {},
        secrets: () => [],
      };
      const t = await handleEmailTest(req("/api/dashboard/notifications/email-test", { to: "owner@example.com" }), testDeps);
      if (set) {
        assert.equal(t.status, 200, `email-test ${site} sender set → 200`);
      } else {
        assert.equal(t.status, 503, `email-test ${site} sender unset → 503`);
        assert.deepEqual(await t.json(), { error: "not_configured" });
        assert.deepEqual(work, [], `email-test ${site}: nothing loaded, counted or sent`);
      }

      const codeWork: string[] = [];
      const codeDeps: RecapEmailCodeDeps = {
        resolveTarget: async () => ({ userId: "u1" }),
        siteOf: async () => site,
        senderConfigured: (s: Site) => siteSenderReady(s, "contact_code", env),
        loadContact: async () => {
          codeWork.push("load");
          return { value: "recap@example.com", record: null, locale: "fr", site } as never;
        },
        claim: async () => {
          codeWork.push("claim");
          return { ok: true };
        },
        generateCode: () => "123456",
        generateSalt: () => "salt",
        issue: async () => {
          codeWork.push("issue");
        },
        drop: async () => {
          codeWork.push("drop");
        },
        send: async () => {
          codeWork.push("send");
          return { ok: true, id: "mock" };
        },
        confirm: async () => ({ ok: false }) as never,
        log: async () => {},
        secrets: () => [],
      };
      const c = await handleSendRecapEmailCode(req("/api/dashboard/notifications/email/code"), codeDeps);
      if (set) {
        assert.equal(c.status, 200, `code ${site} sender set → 200 (${JSON.stringify(await c.clone().json())})`);
      } else {
        assert.equal(c.status, 503, `code ${site} sender unset → 503`);
        assert.deepEqual(await c.json(), { error: "not_configured" });
        assert.deepEqual(codeWork, [], `code ${site}: nothing loaded, counted, stored or sent`);
      }
    }
  }
  console.log("ok: 5. site-aware early check: sender unset → 503 not_configured before any work, set → 200 (reception, vox, leads)");

  // ── 6. Source guards ─────────────────────────────────────────────────
  // 6a. Each listed grant path asks the rule.
  for (const f of Object.keys(GRANT_PATHS_USING_SITE_RULE)) {
    const src = strip(read(f));
    assert.match(src, /from "@\/lib\/site-offers"|from "\.\/site-offers"/, `${f} imports the rule`);
    assert.match(src, /\bsiteAllows(Products)?\(/, `${f} calls siteAllows / siteAllowsProducts`);
  }
  // 6b. In the routes, the refusal comes before every write and outside call.
  const before = (f: string, gate: RegExp, effects: RegExp[]) => {
    const src = strip(read(f));
    const g = src.search(gate);
    assert.ok(g >= 0, `${f}: gate found`);
    for (const e of effects) {
      const i = src.search(e);
      if (i >= 0) assert.ok(g < i, `${f}: the site rule runs before ${e}`);
    }
  };
  const EFFECTS = [/\.insert\(/, /\.update\(users\)/, /createPaymentUrl\(/, /logEvent\(\{/];
  before("app/api/dashboard/hyp/create-payment/route.ts", /siteAllows\(user\.site, offerOfPlan\(plan\)\)/, [/\.insert\(paymentOrders\)/, /createPaymentUrl\(/, /event: "subscription_checkout_started"/]);
  {
    const src = strip(read("lib/order-create.ts"));
    const fn = src.slice(src.indexOf("export async function createProductsOrder"));
    // SITE10: asked on the RAW (shape-validated) lines, before the leads selection.
    // SITE11: with the env and the products the account already holds (a held moved product re-orders).
    const g = fn.search(/siteAllowsProducts\(user\.site, \[raw\.base, \.\.\.raw\.addons\], env, held \? \[held\.base, \.\.\.held\.addons\] : \[\]\)/);
    assert.ok(g >= 0, "createProductsOrder asks the rule on every line");
    for (const e of [/pendingOverageFor\(/, /if \(preview\)/, /\.insert\(paymentOrders\)/, /createPaymentUrl\(/, /logEvent\(/]) {
      assert.ok(g < fn.search(e), `createProductsOrder: the rule runs before ${e}`);
    }
  }
  before("app/api/dashboard/subscription/schedule-change/route.ts", /if \(!siteAllows\(me\.site, offerOfPlan\(body\.plan\)\)\)/, [/scheduledPlan: nextPlan/, /event: "subscription_downgrade_scheduled"/]);
  before("app/api/admin/users/[userId]/route.ts", /siteAllows\(target\.site, offerOfPlan\(body\.plan\)\)/, EFFECTS);
  before("app/api/admin/internal-set-subscription/route.ts", /siteAllows\(t\.site, offerOfPlan\(body\.plan\)\)/, EFFECTS);
  {
    const src = strip(read("lib/product-trial-decision.ts"));
    const fn = src.slice(src.indexOf("export function trialStartDecision"));
    const first = fn.indexOf("if (");
    assert.equal(fn.indexOf("if (account && !siteAllows(account.site, offerOfProduct(product), env))"), first, "wrong_site is the decision's first refusal");
    const start = strip(read("lib/product-trials-start.ts"));
    assert.match(start, /site: users\.site/, "the POST's decision reads the account's site");
    assert.ok(start.indexOf("trialStartDecision(") < start.indexOf("await insertProductTrial("), "decided before the insert");
    assert.match(strip(read("lib/products.ts")), /\{ \.\.\.u, site, trialledProducts/, "`startable` gets the site too");
  }
  // #536: the sign-up trials are decided in ONE function (signupTrialProducts),
  // used by provisioning AND re-applied at verification: the door trial still
  // needs the site's permission.
  assert.match(strip(read("lib/auth/provision-tenant.ts")), /return doorTrial && siteAllows\(site, offerOfProduct\(doorTrial\)\) \? \[doorTrial\] : \[\];/);
  // The trial route keeps mapping every refusal (wrong_site included) to 409 { error: code }.
  assert.match(strip(read("app/api/dashboard/products/trial/route.ts")), /return NextResponse\.json\(\{ error: res\.code \}, \{ status: 409 \}\);/);

  // 6c. No OTHER file grants a plan or a product trial without the rule.
  // Every writer of users.subscription_plan / scheduled_plan / products or
  // of account_product_trials is either a listed grant path or allow-listed
  // here with its reason.
  const NOT_A_NEW_GRANT: Readonly<Record<string, string>> = {
    // #536: verification restarts the SAME sign-up trials, decided by
    // provision-tenant's signupTrialProducts (which asks siteAllows): no new offer.
    "lib/auth/signup-setup.ts": "re-applies the sign-up trials at verification (signupTrialProducts → siteAllows)",
    // ONE TRIAL PER VERIFIED E-MAIL: the admin fresh trial restarts the SAME
    // sign-up trials (signupTrialProducts → siteAllows): no new offer.
    "lib/trial-override.ts": "the admin fresh trial re-applies the sign-up trials (signupTrialProducts → siteAllows)",
    // #669: the vox try account (a fixed id, never a customer, never signs in) is created once with the vox sign-up products: no offer to anyone.
    "lib/voice-try/account.ts": "creates the vox try account (fixed id) with the vox sign-up products; not a customer grant",
    "lib/product-trials-start.ts": "the insert itself; startProductTrial asks trialStartDecision (listed)",
    "lib/order-activation.ts": "activates an order already paid (created through the listed create paths)",
    "app/api/dashboard/hyp/callback/route.ts": "activates an order already paid (never strand a paying customer)",
    "app/api/cron/billing/route.ts": "applies a schedule set through schedule-change (listed) / expiry",
    "app/api/cron/trial-cleanup/route.ts": "expiry / deletion, never a grant",
    "app/api/dashboard/subscription/cancel/route.ts": "cancels, never a grant",
    "app/api/dashboard/subscription/resume/route.ts": "resumes the account's own plan, never a new one",
    "lib/db/seed.ts": "local seed script",
  };
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(path.join(ROOT, dir))) {
      const rel = `${dir}/${n}`;
      if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(n)) files.push(rel);
    }
  };
  walk("app");
  walk("lib");
  // The written fields: the body of every `.set({ … })` / `.values({ … })`.
  const writtenBlocks = (src: string) => [...src.matchAll(/\.(set|values)\(\{([\s\S]*?)\}\)/g)].map((m) => m[2]);
  const GRANTS = /\b(subscriptionPlan|scheduledPlan|products)\s*:/;
  const offenders: string[] = [];
  const writers: string[] = [];
  for (const f of files) {
    const src = strip(read(f));
    const writesUsers =
      /\.(update|insert)\(\s*users\s*\)/.test(src) &&
      (writtenBlocks(src).some((b) => GRANTS.test(b)) || /\.(subscriptionPlan|scheduledPlan|products)\s*=(?!=)/.test(src));
    const writesTrials = /\.insert\(accountProductTrials\)|insertProductTrial\(/.test(src);
    if (!writesUsers && !writesTrials) continue;
    writers.push(f);
    if (f in GRANT_PATHS_USING_SITE_RULE || f in NOT_A_NEW_GRANT) continue;
    offenders.push(f);
  }
  assert.deepEqual(offenders, [], "a new plan / product-trial writer must ask lib/site-offers.ts (GRANT_PATHS_USING_SITE_RULE) or be allow-listed with a reason");
  // The detector sees the known writers (so the guard is not vacuous).
  for (const f of [
    "app/api/admin/users/[userId]/route.ts",
    "app/api/admin/internal-set-subscription/route.ts",
    "app/api/dashboard/subscription/schedule-change/route.ts",
    "lib/product-trials-start.ts",
    "lib/auth/provision-tenant.ts",
    "lib/order-activation.ts",
  ]) {
    assert.ok(writers.includes(f), `the detector sees ${f}`);
  }
  for (const f of [...Object.keys(GRANT_PATHS_USING_SITE_RULE), ...Object.keys(NOT_A_NEW_GRANT)]) {
    assert.ok(files.includes(f), `${f} still exists (stale list entry)`);
  }

  // 6d. The two send routes' production wiring is the site-aware check.
  for (const [f, kind] of [
    ["lib/email-test/deps.ts", "notification_test"],
    ["lib/recap-email-code/deps.ts", "contact_code"],
  ] as const) {
    const src = strip(read(f));
    assert.match(src, new RegExp(`senderConfigured: \\(site\\) => siteSenderReady\\(site, "${kind}"\\)`), `${f}: site-aware sender check`);
    assert.match(src, /siteOf: loadAccountSite/, `${f}: reads the scoped account's site`);
    assert.doesNotMatch(src, /emailSenderConfigured/, `${f}: never the reception-only check`);
  }
  for (const f of ["lib/email-test/handler.ts", "lib/recap-email-code/handler.ts"]) {
    const src = strip(read(f));
    const g = src.indexOf('if (!(await deps.senderConfigured(site))) return fail("not_configured", 503);');
    assert.ok(g > 0, `${f}: the early check`);
    for (const e of ["deps.loadAccount(", "deps.loadContact(", "deps.claim(", "deps.send(", "req.json()"]) {
      const i = src.indexOf(e);
      if (i >= 0) assert.ok(g < i, `${f}: the early check precedes ${e}`);
    }
  }
  console.log("ok: 6. source guards (every grant path asks the rule, before any effect; no unlisted writer; site-aware send wiring)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
