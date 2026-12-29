// Reception: what the billing page and the full-screen gate over it say after
// the payment page: the same sentences on both, and no payment button on
// either while a payment is being checked.
// Renders the REAL BillingClient / TrialExpiredGate. Mock data only.
// Run with:  npx tsx scripts/tests/payment-return-notices.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { BillingClient } from "../../app/[locale]/dashboard/billing/client";
import { billingPlanCards } from "../../app/[locale]/dashboard/billing/plan-cards";
import { HideWhilePaymentHeld } from "../../app/[locale]/dashboard/hide-while-payment-held";
import { TrialExpiredGate } from "../../app/[locale]/dashboard/billing/trial-expired-gate";
import { paymentHold, showsRecentOrder } from "../../lib/payment-return-state";
import { DEFAULT_PLAN_PRICING } from "../../lib/plan-pricing";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const HELP = "https://wa.example.test/mock";
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

// 1. The two rules.
assert.equal(paymentHold("checking"), "checking");
assert.equal(paymentHold("review"), "review");
for (const v of ["failed", "cancelled", "CHECKING", "", null, undefined, ["checking"]]) assert.equal(paymentHold(v), null, JSON.stringify(v));
const asks = (payment: string | null, paid: string | null, recent = true) => showsRecentOrder(recent, { payment, paid });
assert.ok(asks(null, null) && asks("other", "0"));
for (const answered of ["failed", "cancelled", "checking", "review"]) assert.ok(!asks(answered, null), `${answered}: the answer alone`);
for (const [p, d] of [["checking", null], ["review", null], ["cancelled", null], [null, "1"]] as const) assert.equal(asks(p, d), false, `${p} ${d}`);
assert.equal(asks(null, null, false), false);
// The server's own two addresses (lib/payment-save.ts) are the two holds.
const sent = [...read("lib/payment-save.ts").matchAll(/export const (PAYMENT_BEING_CHECKED|PAYMENT_UNDER_REVIEW) = "\?payment=([a-z]+)"/g)].map((m) => `${m[1]} ${paymentHold(m[2])}`);
assert.deepEqual(sent.sort(), ["PAYMENT_BEING_CHECKED checking", "PAYMENT_UNDER_REVIEW review"]);
console.log("  ✓ the two rules");

for (const l of ["fr", "en", "he"] as const) {
  const messages = JSON.parse(read(`messages/${l}.json`));
  const M = messages.DashboardBilling;
  const wrap = (query: string, node: ReactNode) =>
    renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(SearchParamsContext.Provider, { value: new URLSearchParams(query) }, h(NextIntlClientProvider, { locale: l, messages, timeZone: "UTC" }, node))),
    );
  const upgrade = text(M.planUpgradeCta).split("{")[0].trim();

  // 2. The billing page.
  const page = (query: string, over: object = {}) =>
    wrap(query, h(BillingClient, { plans: billingPlanCards("global"), pricing: DEFAULT_PLAN_PRICING, currentPlanKey: "global", hintedPlanKey: null, initialBilling: "monthly", email: "mock@example.test", autoRenew: false, planCheckoutOpen: true, supportUrl: HELP, ...over }));
  assert.ok(text(page("")).includes(upgrade), `${l}: the control: an upgrade button is there`);
  for (const [payment, said] of [["checking", M.paymentChecking], ["review", M.paymentReview]] as const) {
    for (const planCheckoutOpen of [true, false]) {
      const html = page(`payment=${payment}`, { planCheckoutOpen });
      const notice = new RegExp(`<div role="status" data-payment-hold="${payment}"[\\s\\S]*?</div>`).exec(html)?.[0] ?? "";
      assert.ok(text(notice).includes(said), `${l} ${payment}: its sentence`);
      assert.doesNotMatch(notice, /red-/, `${l} ${payment}: not an error`);
      assert.ok(notice.includes(`href="${HELP}"`), `${l} ${payment}: the contact`);
      assert.ok(!text(html).includes(upgrade), `${l} ${payment}: no pay button`);
      assert.ok(!text(html).includes(M.paymentFailed), `${l} ${payment}: never « failed, try again »`);
    }
  }
  for (const payment of ["checking", "review"]) assert.ok(!page(`payment=${payment}`, { supportUrl: null }).includes(`>${messages.Support.waLabel}<`), `${l} ${payment}: no contact without a link`);
  const settled = text(page("payment=checking&order=x", { heldOrderPaid: true }));
  assert.ok(settled.includes(M.paymentSuccess) && !settled.includes(M.paymentChecking) && settled.includes(upgrade), `${l}: that order is paid by now: the usual message`);

  // 3. The gate, over that same page.
  const gate = (query: string, over: object = {}) =>
    wrap(query, h(TrialExpiredGate, { plans: billingPlanCards("global"), pricing: DEFAULT_PLAN_PRICING, planCheckoutOpen: true, logoutAction: async () => {}, supportUrl: HELP, ...over }));
  for (const over of [{}, { paused: true }, { gateKind: "subscription" }]) {
    const at = `${l} ${JSON.stringify(over)}`;
    assert.ok(gate("", over).includes(`>${M.gateSelect}<`), `${at}: the control: a pay button is there`);
    for (const [payment, said] of [["checking", M.paymentChecking], ["review", M.paymentReview]] as const) {
      const html = gate(`payment=${payment}`, { ...over, recentOrder: true });
      assert.ok(text(html).includes(said) && html.includes(`href="${HELP}"`), `${at} ${payment}: the gate says it, with the contact`);
      assert.ok(!html.includes(`>${M.gateSelect}<`) && !html.includes("data-recent-order"), `${at} ${payment}: no pay button, no question`);
      assert.ok(text(html).includes(M.gateLogout), `${at} ${payment}: signing out stays`);
    }
    const recent = gate("", { ...over, recentOrder: true });
    assert.ok(text(recent).includes(M.recentOrder) && recent.includes(`>${M.gateSelect}<`), `${at}: the question, and the pay buttons stay`);
    assert.ok(!gate("payment=cancelled", { ...over, recentOrder: true }).includes("data-recent-order"), `${at}: not after a cancelled payment`);
    assert.ok(!gate("", over).includes("data-recent-order"), `${at}: no recent order, no question`);
    // A failed or cancelled payment: the billing page's own line, and the pay buttons stay.
    const line = (html: string) => /<p role="status" data-payment-result=[\s\S]*?<\/p>/.exec(html)?.[0] ?? null;
    for (const [payment, said] of [["failed", M.paymentFailed], ["cancelled", M.paymentCancelled]] as const) {
      const html = gate(`payment=${payment}`, over);
      assert.ok(line(html) && text(line(html)!).includes(said), `${at} ${payment}: said on the gate`);
      assert.equal(line(html), line(page(`payment=${payment}`)), `${at} ${payment}: the same line as the billing page`);
      assert.ok(html.includes(`>${M.gateSelect}<`), `${at} ${payment}: the pay buttons stay`);
    }
    for (const query of ["", "payment=checking", "payment=review", "payment=other"]) assert.equal(line(gate(query, over)), null, `${at} ${query}: no result line`);
  }
}
console.log("  ✓ the billing page and the gate say the same thing, and hold no pay button meanwhile");

// 4. The banners above that page: no « Subscribe / Renew » over « do not pay a second time ».
const banner = (query: string) => renderToStaticMarkup(h(SearchParamsContext.Provider, { value: new URLSearchParams(query) }, h(HideWhilePaymentHeld, null, "Subscribe")));
for (const q of ["", "payment=failed", "payment=cancelled", "paid=1"]) assert.equal(banner(q), "Subscribe", q);
for (const q of ["payment=checking", "payment=review"]) assert.equal(banner(q), "", q);
const layout = read("app/[locale]/dashboard/layout.tsx");
for (const inside of [/<GraceBanner[\s\S]*?\/>/, /<WhatsappPlanBanner[^>]*\/>/, /\{planCheckoutOpen \? \(\s*<Link\s+href="\/dashboard\/billing"[\s\S]*?<TrialSupportLink[^>]*\/>\s*\)\}/]) {
  assert.match(layout, new RegExp(`<HideWhilePaymentHeld>\\s*${inside.source}\\s*</HideWhilePaymentHeld>`), inside.source);
}

// 5. Where the facts come from: the server, for the signed-in account.
assert.match(read("app/[locale]/dashboard/layout.tsx"), /hasRecentOrder\(session\.user\.id\)\.catch\(\(\) => false\)/);
assert.match(read("app/[locale]/dashboard/billing/page.tsx"), /paymentHold\(payment\) === "checking" && typeof order === "string" && \(await orderIsPaid\(session\.user\.id, order\)\)/);
assert.match(read("app/[locale]/dashboard/billing/client.tsx"), /showsRecentOrder\(stats\?\.recentOrder === true/);
console.log("payment-return-notices: ok");
