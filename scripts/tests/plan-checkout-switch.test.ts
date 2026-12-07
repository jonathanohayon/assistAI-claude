// Unit tests for PLAN_CHECKOUT (lib/plan-checkout-switch.ts): the parser,
// the 3 modes x tenant/admin table, where the create-payment route applies it
// (first on the legacy path, before any validation read, order row or HYP
// call), the screens (one server-computed boolean, no pay button rendered
// when closed, a support link instead), the source guard (the env name never
// appears in client code) and the i18n line in fr / en / he.
// The route's behaviour with recording doubles: plan-checkout-route.test.ts.
// Run with:  npx tsx scripts/tests/plan-checkout-switch.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { planCheckoutAllowed, planCheckoutMode } from "../../lib/plan-checkout-switch";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

// 1. Parser: off unless explicitly "admin" or "on" (UNSET = OFF).
const parse: Array<[string | undefined, string]> = [
  [undefined, "off"],
  ["", "off"],
  ["off", "off"],
  ["yes", "off"],
  ["true", "off"],
  ["1", "off"],
  ["all", "off"],
  ["admins", "off"],
  ["admin", "admin"],
  [" Admin ", "admin"],
  ["on", "on"],
  [" ON ", "on"],
];
for (const [v, want] of parse) assert.equal(planCheckoutMode({ PLAN_CHECKOUT: v }), want, String(v));
assert.equal(planCheckoutMode({}), "off");
assert.equal(planCheckoutMode({ PRODUCT_ORDERS: "on", CLIENT_AGENT: "all", HYP_TOKENS_ENABLED: "1" }), "off", "other flags never open it");

// 2. Modes x account.
const table: Array<[ReturnType<typeof planCheckoutMode>, boolean, boolean]> = [
  ["off", false, false],
  ["off", true, false],
  ["admin", false, false],
  ["admin", true, true],
  ["on", false, true],
  ["on", true, true],
];
for (const [mode, admin, want] of table) assert.equal(planCheckoutAllowed(mode, admin), want, `${mode}/${admin ? "admin" : "tenant"}`);

// 3. The route: the gate is the first thing on the legacy path (after the
// products branch), before validation, the user read, pricing, the order row
// and HYP; the products branch does not read it.
const route = read("app/api/dashboard/hyp/create-payment/route.ts");
const productsBranch = route.indexOf('Object.prototype.hasOwnProperty.call(raw, "products")');
const productsReturn = route.indexOf("return NextResponse.json(r.body, { status: r.status });");
const gate = route.indexOf("planCheckoutAllowed(checkoutMode, checkoutAdmin)");
assert.ok(productsBranch > 0 && productsReturn > productsBranch && gate > productsReturn, "the gate opens the legacy path, after the products branch");
assert.equal(route.slice(productsBranch, productsReturn).includes("planCheckout"), false, "the products branch never reads PLAN_CHECKOUT");
for (const after of ["isValidPlanKey(plan)", "canPurchasePlan(plan", "getPlanPricingMap()", ".insert(paymentOrders)", "logEvent(", "createPaymentUrl({", "deletionLockedUntil:"]) {
  const i = route.indexOf(after);
  assert.ok(i > gate, `${after} comes after the gate`);
}
assert.match(route, /\{ error: "plan_checkout_off" \}, \{ status: 403 \}/);
// The callback activates a paid order whatever the mode.
for (const f of ["app/api/dashboard/hyp/callback/route.ts", "lib/order-activation.ts"]) {
  assert.doesNotMatch(read(f), /PLAN_CHECKOUT|plan-checkout-switch|planCheckout(Mode|Allowed)/, f);
}

// 4. Screens: one boolean computed on the server from the switch + the
// session's admin flag, passed to both entry points.
const layout = read("app/[locale]/dashboard/layout.tsx");
const page = read("app/[locale]/dashboard/billing/page.tsx");
assert.match(layout, /planCheckoutAllowed\(planCheckoutMode\(\), me\?\.role === "admin"\)/);
assert.match(layout, /planCheckoutOpen=\{planCheckoutOpen\}/);
assert.match(page, /planCheckoutAllowed\(planCheckoutMode\(\), me\?\.role === "admin"\)/);
assert.match(page, /role: users\.role/);
assert.match(page, /planCheckoutOpen=\{planCheckoutOpen\}/);
for (const f of ["app/[locale]/dashboard/layout.tsx", "app/[locale]/dashboard/billing/page.tsx"]) {
  assert.doesNotMatch(read(f), /^\s*["']use client["']/m, `${f} must stay a server component`);
}

// The gate: no pay button unless open, the line + the support link otherwise.
const gateSrc = read("app/[locale]/dashboard/billing/trial-expired-gate.tsx");
const selectBtn = gateSrc.indexOf('t("gateSelect")');
const openGuard = gateSrc.lastIndexOf("{planCheckoutOpen && (", selectBtn);
assert.ok(openGuard > 0 && selectBtn > openGuard, "the gate's pay button is rendered only when open");
assert.equal(gateSrc.split("startPayment(p.key)").length - 1, 1, "one pay button in the gate");
assert.match(gateSrc, /if \(!planCheckoutOpen \|\| loadingPlan\) return;/);
assert.match(gateSrc, /const supportLink = supportHref\(tSupport\("waGreeting"\), supportPhone\);/);
assert.match(gateSrc, /\{!planCheckoutOpen && \([\s\S]*?supportLink \? t\("checkoutClosed"\) : t\("checkoutClosedNoContact"\)[\s\S]*?\{supportLink && \(\s*<a\s+href=\{supportLink\}/);
// The gate keeps its sign-out: never a dead end.
assert.match(gateSrc, /t\("gateLogout"\)/);

// The billing page: no renew / upgrade button, the line + the support link.
const client = read("app/[locale]/dashboard/billing/client.tsx");
assert.match(client, /function openPayment\(planKey: PlanKey, period: Billing = billing\) \{\n\s+if \(!planCheckoutOpen\) return;/);
assert.match(client, /view=\{planCheckoutOpen \? view : closedCheckoutView\(view, supportPhone !== null\)\}/);
assert.match(read("app/[locale]/dashboard/billing/renewal-view.ts"), /export function closedCheckoutView[\s\S]*?renewButton: false \};/);
assert.match(client, /\? planCheckoutOpen\n\s+\? \{\n\s+kind: "button",[\s\S]*?onClick: \(\) => openPayment\(plan\.key\),[\s\S]*?\}\n\s+: null/);
assert.equal(client.split("openPayment(").length - 1, 3, "openPayment: its definition + renew + upgrade, nothing else");
assert.match(client, /\{!planCheckoutOpen && \(\s*<CheckoutClosedNotice\s+text=\{t\("checkoutClosed"\)\}\s+textNoContact=\{t\("checkoutClosedNoContact"\)\}\s+linkLabel=\{tSupport\("waLabel"\)\}\s+href=\{supportHref\(tSupport\("waGreeting"\), supportPhone\)\}/);
// PlanCard renders no CTA for a null action.
assert.match(read("components/plans/PlanCard.tsx"), /action: PlanCardAction \| null;[\s\S]*\{action && \(\s*<div className="mt-auto pt-7">/);

// 5. Source guard: the env name never reaches client code. Every file that
// starts with "use client" under app/, components/, lib/, i18n/.
const clientFiles: string[] = [];
for (const dir of ["app", "components", "lib", "i18n"]) {
  for (const e of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !/\.(tsx?|jsx?|mjs)$/.test(e.name)) continue;
    const f = path.join(e.parentPath ?? e.path, e.name);
    const src = readFileSync(f, "utf8");
    if (/^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(src)) clientFiles.push(f);
  }
}
assert.ok(clientFiles.length > 20, `found only ${clientFiles.length} client files`);
for (const f of [path.join(ROOT, "app/[locale]/dashboard/billing/client.tsx"), path.join(ROOT, "app/[locale]/dashboard/billing/trial-expired-gate.tsx")]) {
  assert.ok(clientFiles.includes(f), `${f} is a client file`);
}
for (const f of clientFiles) {
  const src = readFileSync(f, "utf8");
  assert.ok(!src.includes("PLAN_CHECKOUT"), `${path.relative(ROOT, f)} names PLAN_CHECKOUT`);
  assert.ok(!src.includes("plan-checkout-switch"), `${path.relative(ROOT, f)} imports the switch`);
}

// 6. i18n: the line in fr / en / he, and the support keys the link uses.
const WANT: Record<string, string> = {
  fr: "Le paiement en ligne ouvre bientôt. Écrivez-nous pour activer votre offre.",
  en: "Online payment opens soon. Write to us to activate your plan.",
  he: "התשלום המקוון ייפתח בקרוב. כתבו לנו כדי להפעיל את התוכנית שלכם.",
};
for (const [locale, text] of Object.entries(WANT)) {
  const m = JSON.parse(read(`messages/${locale}.json`)) as Record<string, Record<string, string>>;
  assert.equal(m.DashboardBilling.checkoutClosed, text, `${locale} DashboardBilling.checkoutClosed`);
  for (const k of ["waLabel", "waGreeting"]) assert.ok(m.Support[k]?.trim(), `${locale} Support.${k}`);
}

console.log("plan-checkout-switch: all passed");
