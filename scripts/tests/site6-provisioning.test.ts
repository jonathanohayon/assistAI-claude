// SITE6 unit tests: the product an account is born with per site, the vox
// trial terms, the onboarding site gate, and the source guards that keep the
// default-tenant fallback closed. The rows themselves are proven against a
// throwaway Postgres in scripts/site6-provisioning-db.sh.
// Run with:  npx tsx scripts/tests/site6-provisioning.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { onboardingPageFor, onboardingPurchaseRefused } from "../../lib/onboarding-site";
import {
  PRODUCT_TRIAL_DAYS,
  PRODUCT_TRIAL_MINUTES,
  PRODUCT_TRIAL_OVERRIDES,
  productTrialTerms,
  productTrialWindow,
} from "../../lib/product-trials";
import { PRODUCTS } from "../../lib/product-values";
import { TRIAL_DURATION_MS, TRIAL_MINUTES_INCLUDED } from "../../lib/trial";
import { DEFAULT_CONNECTOR_LIMITS } from "../../lib/connectors/limits";
import { scanSources } from "./helpers/source-scan";

const root = join(__dirname, "..", "..");
const code = (f: string) => readFileSync(join(root, f), "utf8");

// ── The vox trial terms: 14 days / 100 min for connect, the rest unchanged ──
assert.equal(PRODUCT_TRIAL_DAYS, 7, "the default days are unchanged");
assert.equal(PRODUCT_TRIAL_MINUTES, 30, "the default minutes are unchanged");
assert.deepEqual(productTrialTerms("connect"), { days: 14, minutes: 100 });
for (const p of PRODUCTS) {
  if (p === "connect") continue;
  assert.deepEqual(productTrialTerms(p), { days: 7, minutes: 30 }, `${p} keeps 7 d / 30 min`);
}
assert.deepEqual(Object.keys(PRODUCT_TRIAL_OVERRIDES), ["connect"], "connect is the only override");
// The connect terms are the account-wide sign-up trial's (which enforces them for a vox account).
assert.equal(productTrialTerms("connect").days * 24 * 3600_000, TRIAL_DURATION_MS);
assert.equal(productTrialTerms("connect").minutes, TRIAL_MINUTES_INCLUDED);

const T0 = new Date("2026-11-01T10:00:00.000Z");
const wc = productTrialWindow(T0, "connect");
assert.equal(wc.endsAt.toISOString(), "2026-11-15T10:00:00.000Z");
assert.equal(wc.minutesIncluded, 100);
for (const p of ["sales", "reception", "reception_multi"] as const) {
  const w = productTrialWindow(T0, p);
  assert.equal(w.endsAt.toISOString(), "2026-11-08T10:00:00.000Z", `${p} window`);
  assert.equal(w.minutesIncluded, 30, `${p} minutes`);
}
// No product: the default window (unchanged for any caller that passes none).
assert.deepEqual(productTrialWindow(T0), { startedAt: T0, endsAt: new Date("2026-11-08T10:00:00.000Z"), minutesIncluded: 30 });
// insertProductTrial applies the product's terms.
assert.match(code("lib/product-trials-start.ts"), /productTrialWindow\(now, product\)/);

// ── Two agents in trial (the connector cap, B1; Jonathan 16/12: was one) ──────
assert.equal(DEFAULT_CONNECTOR_LIMITS.trial, 2, "a trial account may have TWO connectors");

// ── The onboarding gate: reception only ───────────────────────────────────
for (const s of ["reception", null, undefined, "", "other"]) {
  assert.equal(onboardingPurchaseRefused(s), false, `${String(s)} buys at onboarding (reception)`);
  assert.equal(onboardingPageFor(s), "wizard", `${String(s)} sees the wizard`);
}
assert.equal(onboardingPurchaseRefused("vox"), true);
assert.equal(onboardingPurchaseRefused("leads"), true);
assert.equal(onboardingPageFor("vox"), "vox");
assert.equal(onboardingPageFor("leads"), "leads", "SITE10: leads goes straight to the campaigns dashboard");

// The route checks the site BEFORE any Twilio call (the DB suite proves zero calls).
const route = code("app/api/onboarding/provision/route.ts");
const gate = route.indexOf("onboardingProvisionFor(");
assert.ok(gate > 0, "the provision route reads the gate");
// B5: the purchase / trunk / release run inside lib/phone/provision.ts, which
// the route calls; neither it nor the search may run before the gate.
for (const call of ["searchAvailableNumbers(", "provisionNumber("]) {
  const at = route.indexOf(call, route.indexOf("export async function POST"));
  assert.ok(at > gate, `${call} comes after the site gate`);
}
assert.doesNotMatch(route, /purchaseNumber\(|addNumberToTrunk\(|releaseNumber\(/, "no direct provider call in the route (all through provisionNumber)");
assert.match(route, /\{ error: "wrong_site" \}, \{ status: 409 \}/);

// The /onboarding page: vox → redirect to the vox site, leads → the campaigns dashboard, both before the wizard.
const page = code("app/[locale]/onboarding/page.tsx");
assert.match(page, /onboardingPageFor\(meCheck\?\.site\)/);
assert.ok(page.indexOf("onboardingPageFor(") < page.indexOf("<WizardCard"), "the gate runs before the wizard renders");

// ── provisionTenant per site (source shape; rows in the DB suite) ──────────
const prov = code("lib/auth/provision-tenant.ts");
assert.match(prov, /VOX_SIGNUP_PRODUCTS: AccountProductsRecord = \{ base: "connect", addons: \[\] \}/);
assert.match(prov, /products: signupProductsFor\(input\.site\)/);
assert.match(prov, /LEADS_SIGNUP_PRODUCTS: AccountProductsRecord = \{ base: "sales", addons: \[\] \}/, "SITE10: leads is born with the sales product");
assert.doesNotMatch(prov, /TODO\("SITE10"\)/, "SITE10 resolved the leads TODO");

// ── The default-tenant fallback is CLOSED: no definition, no caller ────────
const scan = scanSources(["app", "lib"], { ext: /\.(ts|tsx|mjs)$/ });
assert.ok(scan.files.length > 100, "the scan read the tree");
for (const f of scan.files) {
  const t = scan.text.get(f)!;
  // Comments may name the old function; no code may define or call it.
  const codeOnly = t.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(codeOnly, /resolveDefaultTenant|byDefault\s*:/, `${f} has no default-tenant lookup`);
}

console.log("ALL SITE6 PROVISIONING TESTS PASSED");
