// B1: ordering Connect on the vox billing page.
//   1. orders closed (production's switches): the page is byte-identical with
//      and without a payment return in its address; no button;
//   2. open: the button per plan state (order / renew), never beside « Le
//      paiement en ligne ouvre bientôt »; a deferred trial has none;
//   3. a free unlimited account: one sentence, no button;
//      a recent order with no result: a question, the button stays;
//      a payment being checked: its sentence, no button, until that order is paid;
//   4. the return: « paid » in the address is never believed, only the server's
//      paid order; failed / cancelled;
//   5. the steps (order-flow.ts) with a fake fetch: a preview first, the page's
//      locale, monthly only; one request per double click; a changed amount is
//      shown, not paid; every refusal has its sentence; https only.
// Mock data only: no DB, no network, no payment.
// Run with:  npx tsx scripts/tests/vox-order-page.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import type { VoxBillingDeps } from "../../app/vox-site/[locale]/compte/billing-source";
import type { VoxBillingAccount, VoxPayment } from "../../components/vox/billing";
import { voxOrderError, voxOrderQuote, voxPaymentUrl, type VoxBillingQuery } from "../../components/vox/billing-order";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { createOrderFlow, VOX_ORDER_URL, type VoxOrderState } from "../../components/vox/order-flow";
import { formatPaymentAmount } from "../../components/vox/payment-amount";
import { voxPricing } from "../../components/vox/pricing";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { defaultConnectorLimits } from "../../lib/connectors/limits";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

globalThis.fetch = (async () => {
  throw new Error("no network in this test");
}) as typeof fetch;

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ");

const NOW = new Date("2026-12-22T10:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();
const acc = (over: Partial<VoxBillingAccount>): VoxBillingAccount => ({ subscriptionStatus: "active", trialEndsAt: null, paidUntil: day(12), role: "user", site: "vox", ...over });
const TRIAL = acc({ subscriptionStatus: "trialing", trialEndsAt: day(5), paidUntil: null });
const OVER = acc({ subscriptionStatus: "trial_paused", trialEndsAt: day(-1), paidUntil: null });
const EXPIRED = acc({ subscriptionStatus: "expired", paidUntil: day(-9) });
const FREE = acc({ paidUntil: "2099-12-31T00:00:00.000Z" });
const PAID_ORDER: VoxPayment = { id: "00000000-0000-4000-8000-000000000001", paidAt: "2026-12-22T09:58:00.000Z", createdAt: "2026-12-22T09:50:00.000Z", amount: 49, currency: "EUR", period: "monthly" };

const CLOSED = { CLIENT_AGENT: "all", CONNECTORS_WRITE: "on" };
const OPEN = { ...CLOSED, PRODUCT_ORDERS: "on" };
const agent = (i: number) => ({ id: `00000000-0000-4000-8000-00000000010${i}`, name: `agent-${i}`, numberE164: null, mode: "lead", enabled: true, derived: false, state: "online", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true });
type O = { account?: VoxBillingAccount; env?: Record<string, string>; payments?: VoxPayment[]; query?: VoxBillingQuery; supportUrl?: string | null; deferred?: boolean; recent?: boolean | "throws"; agents?: number };
function deps(o: O): VoxBillingDeps {
  return {
    userId: async () => "user-mock",
    isAdmin: async () => false,
    loadPage: async () => ({ connectors: Array.from({ length: o.agents ?? 0 }, (_, i) => agent(i)), limits: { max: 5, used: 0, inTrial: false }, canAdd: { ok: false, reason: "orders_closed" }, legacyConversion: { willConvert: false, numberE164: null } }),
    env: o.env ?? OPEN,
    loadAccount: async () => o.account ?? acc({}),
    trialSecondsUsed: async () => 0,
    loadPayments: async () => o.payments ?? [],
    loadConnectorRows: async () => [],
    loadPricing: async () => voxPricing({ catalogue: defaultProductCatalogue() })!,
    loadConnectorLimits: async () => defaultConnectorLimits(),
    loadUsage: async () => null,
    hasRecentOrder: async () => {
      if (o.recent === "throws") throw new Error("mock read error");
      return o.recent === true;
    },
    supportEmail: null,
    supportUrl: o.supportUrl ?? null,
    now: () => NOW,
    ...(o.deferred ? { loadTrialState: async () => ({ reused: false, deferred: { cause: "key_missing" } }) } : {}),
  } as VoxBillingDeps;
}
const page = async (l: VoxLocale, o: O = {}) => wrap(l, await renderBillingPage(l, deps(o), true, o.query));

/** The route's 200 body, as lib/order-create.ts builds it. */
const quote = (over: Record<string, unknown> = {}) => ({
  amount: 49,
  currency: "EUR",
  lines: [{ kind: "base", product: "connect", period: "monthly", amount: 49 }],
  terms: [{ kind: "base", product: "connect", price: 49, includedMinutes: 500, overageRate: 0.2, currency: "EUR" }],
  changes: [],
  ...over,
});
const PAY = "https://pay.example.test/p/?order=mock";

type Reply = { status: number; body: unknown } | "throw";
function flowOf(replies: Reply[], locale: VoxLocale = "fr") {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const left: string[] = [];
  const states: VoxOrderState[] = [];
  const flow = createOrderFlow({
    locale,
    fetchImpl: (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      const r = replies[sent.length - 1];
      assert.ok(r, "no request beyond the expected ones");
      if (r === "throw") throw new Error("mock network error");
      return new Response(JSON.stringify(r.body), { status: r.status });
    }) as unknown as typeof fetch,
    leave: (u) => void left.push(u),
    onChange: (s) => void states.push(s),
  });
  return { flow, sent, left, states };
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const QUERIES: VoxBillingQuery[] = [{ paid: "1" }, { payment: "failed" }, { payment: "cancelled" }];

  for (const l of VOX_LOCALES) {
    const K = VOX_MESSAGES[l].Vox.account.billing.order;
    const soon = VOX_MESSAGES[l].Vox.activate.text;

    // ── 1. closed ──
    for (const account of [TRIAL, OVER, EXPIRED, acc({}), FREE]) {
      const base = await page(l, { account, env: CLOSED });
      assert.doesNotMatch(base, /<button|data-order|data-payment-return/, `${l} ${account.subscriptionStatus}: closed → no order control`);
      for (const query of QUERIES) assert.equal(await page(l, { account, env: CLOSED, query, payments: [] }), base, `${l}: closed → the address changes nothing`);
    }
    // The orders switch without the client agent for everyone: closed too.
    assert.doesNotMatch(await page(l, { account: TRIAL, env: { ...OPEN, CLIENT_AGENT: "admin" } }), /data-order/, `${l}: closed by the client agent's switch`);

    // ── 2. open ──
    for (const [account, title, button, line] of [
      [TRIAL, K.titleNew, K.subscribe, K.newTrial],
      [OVER, K.titleNew, K.subscribe, K.new],
      [EXPIRED, K.titleRenew, K.renew, K.new],
      [acc({}), K.titleRenew, K.renew, K.more],
    ] as const) {
      const html = await page(l, { account });
      const tag = `${l} ${account.subscriptionStatus}`;
      const at = html.indexOf('data-order-offer="open"');
      assert.ok(at > 0, `${tag}: the order card`);
      const card = text(html.slice(html.lastIndexOf("<section", at), html.indexOf("</section>", at)));
      assert.ok(card.includes(title) && card.includes(line), `${tag}: its words`);
      assert.match(html, new RegExp(`data-order-open=""[^>]*>${button}</button>`), `${tag}: the button`);
      assert.ok(!text(html).includes(soon), `${tag}: never « opens soon » beside a button`);
      assert.ok(!html.includes("data-payment-return"), `${tag}: no return message without one in the address`);
    }
    const deferred = await page(l, { account: OVER, deferred: true });
    assert.ok(deferred.includes("data-trial-deferred") && !deferred.includes("data-order"), `${l}: a deferred trial: its line, no order`);

    // ── 3. free unlimited ──
    for (const query of [{}, ...QUERIES]) {
      const free = await page(l, { account: FREE, query });
      assert.ok(free.includes('data-order-offer="free_unlimited"') && text(free).includes(K.free) && text(free).includes(K.freeLede), `${l}: free unlimited: its sentence`);
      assert.doesNotMatch(free, /data-order-open/, `${l}: free unlimited: no button`);
      assert.doesNotMatch(text(free), /€|2099/, `${l}: free unlimited: no price and no technical end date`);
      assert.match(text(await page(l, { account: acc({}) })), /€/, "presence: a paying account sees its prices");
    }

    // ── 3b. a recent order with no result: a question, and the order button stays ──
    const recent = async (o: O) => page(l, { account: TRIAL, recent: true, ...o });
    for (const [query, asks, back] of [
      [{}, true, null],
      [{ payment: "failed" }, false, "failed"],
      [{ paid: "1" }, true, null], // the address is not believed: the waiting order speaks
      [{ payment: "cancelled" }, false, "cancelled"],
      [{ payment: "checking" }, false, "checking"],
      [{ payment: "review" }, false, "review"],
    ] as [VoxBillingQuery, boolean, string | null][]) {
      const html = await recent({ query });
      const at = `${l} ${JSON.stringify(query)}`;
      assert.equal(html.includes("data-order-recent"), asks, `${at}: the question`);
      assert.equal(text(html).includes(K.recent), asks, `${at}: its sentence`);
      assert.equal(/data-payment-return="([a-z]+)"/.exec(html)?.[1] ?? null, back, `${at}: what the return says`);
      assert.equal(html.includes("data-order-open"), back !== "checking" && back !== "review", `${at}: the order button`);
    }
    assert.ok((await recent({ account: acc({}), payments: [PAID_ORDER] })).includes("data-order-recent"), `${l}: a renewal too`);
    assert.doesNotMatch(await page(l, { account: TRIAL }), /data-order-recent/, `${l}: no recent order, no question`);
    assert.doesNotMatch(await recent({ env: CLOSED }), /data-order/, `${l}: closed: nothing`);
    const broken = await page(l, { account: TRIAL, recent: "throws" });
    assert.ok(!broken.includes("data-order-recent") && broken.includes("data-order-open"), `${l}: a read that fails never breaks the page`);

    // ── 3b'. a payment being checked: its sentence, no order button, no « try again » ──
    for (const account of [TRIAL, OVER, EXPIRED, acc({})]) {
      for (const payment of ["checking", "review"] as const) {
        for (const env of [OPEN, CLOSED]) {
          const html = await page(l, { account, env, query: { payment }, supportUrl: "https://wa.example.test/mock" });
          const at = `${l} ${payment} ${account.subscriptionStatus} ${env === OPEN ? "open" : "closed"}`;
          assert.ok(text(html).includes(K.back[payment]), `${at}: said, even when payments were closed meanwhile`);
          assert.doesNotMatch(html, /data-order-open|data-order-offer/, `${at}: no order button`);
          assert.ok(text(html).includes(K.lasting) && html.includes('href="https://wa.example.test/mock"'), `${at}: the contact`);
        }
      }
    }
    for (const payment of ["checking", "review"]) assert.ok(!text(await page(l, { query: { payment } })).includes(K.lasting), `${l} ${payment}: no contact line without a contact`);
    // Settled: that order is among the account's paid ones. Another id, or none, settles nothing.
    const checked = (query: VoxBillingQuery) => page(l, { payments: [PAID_ORDER], query: { payment: "checking", ...query } });
    const settled = await checked({ order: PAID_ORDER.id });
    assert.ok(settled.includes('data-payment-return="received"') && settled.includes("data-order-open"), `${l}: paid by now: the usual message, the button is back`);
    for (const order of [undefined, "00000000-0000-4000-8000-000000000002", [PAID_ORDER.id]]) assert.ok((await checked({ order })).includes('data-payment-return="checking"'), `${l}: ${JSON.stringify(order)}: still checking`);
    assert.ok((await page(l, { payments: [PAID_ORDER], query: { payment: "review", order: PAID_ORDER.id } })).includes('data-payment-return="review"'), `${l}: « review » is never settled by the address`);
    // ── 3c. more agents than the plan includes: said before the payment ──
    for (const [agents, says] of [[0, false], [1, false], [2, true]] as const) {
      const html = await page(l, { account: TRIAL, agents });
      assert.equal(html.includes("data-order-agents"), says, `${l}: ${agents} agent(s)`);
      if (says) assert.ok(html.indexOf("data-order-agents") < html.indexOf("data-order-open"), `${l}: before the button`);
    }

    // ── 4. the return ──
    const back = async (o: O) => {
      const html = await page(l, o);
      const m = /data-payment-return="([a-z]+)"[^>]*>.*?<p>(.*?)<\/p>/.exec(html);
      return m ? { kind: m[1], said: text(m[2]).trim() } : null;
    };
    const lie = await back({ account: TRIAL, query: { paid: "1" } });
    assert.deepEqual(lie, { kind: "none", said: K.back.none }, `${l}: « paid » with no paid order on the server is not believed`);
    const got = await back({ payments: [PAID_ORDER], query: { paid: "1" } });
    const date = l === "fr" ? "22 décembre 2026" : "22 December 2026";
    const until = l === "fr" ? "3 janvier 2027" : "3 January 2027";
    const eur = text(formatPaymentAmount(49, "EUR", l));
    assert.deepEqual(got, { kind: "received", said: `${K.back.received.replace("{date}", date).replace("{amount}", eur)} ${K.back.activeUntil.replace("{date}", until)}` }, `${l}: the server's own order and date`);
    const notActive = await back({ account: EXPIRED, payments: [PAID_ORDER], query: { paid: "1" } });
    assert.ok(notActive?.kind === "received" && !notActive.said.includes(K.back.activeUntil.split("{")[0].trim()), `${l}: a plan that is not active is never called active`);
    assert.deepEqual(await back({ payments: [PAID_ORDER], query: { payment: "failed" } }), { kind: "failed", said: K.back.failed });
    assert.deepEqual(await back({ query: { payment: "cancelled" } }), { kind: "cancelled", said: K.back.cancelled });
    for (const query of [{ paid: "0" }, { paid: ["1", "1"] }, { payment: "<b>x</b>" }, { payment: "account_gone" }]) assert.equal(await back({ query }), null, `${l}: ${JSON.stringify(query)} says nothing`);
    const help = "https://wa.example.test/mock";
    assert.ok((await page(l, { query: { payment: "failed" }, supportUrl: help })).includes(`href="${help}"`), `${l}: failed: the support link when there is one`);
  }
  console.log("  ✓ closed = today's page; open, free unlimited, and the return told by the server");

  // ── 5. the steps ──
  for (const l of VOX_LOCALES) {
    const { flow, sent, left } = flowOf([{ status: 200, body: { ...quote(), preview: true } }, { status: 200, body: { ...quote(), url: PAY } }], l);
    await Promise.all([flow.start(), flow.start()]);
    assert.deepEqual(sent, [{ url: VOX_ORDER_URL, body: { products: { base: "connect", addons: [] }, period: "monthly", locale: l, preview: true } }], `${l}: a double click → one preview, the page's locale, monthly`);
    assert.deepEqual([flow.get().open, flow.get().busy, flow.get().quote?.amount, left.length], [true, false, 49, 0], `${l}: the amount shown, nobody has left`);
    await Promise.all([flow.pay(), flow.pay()]);
    assert.equal(sent.length, 2, `${l}: a double click → one order`);
    assert.deepEqual(sent[1].body, { products: { base: "connect", addons: [] }, period: "monthly", locale: l, expected: { amount: 49, currency: "EUR", minutes: 500 } }, `${l}: the real order, with what the dialog shows`);
    assert.deepEqual([left, flow.get().busy], [[PAY], true], `${l}: leaving, the button stays held`);
  }
  {
    // The amount moved between the two: refused by the route with the new quote, or (an older route) found by the page.
    // Shown, not paid; the next click sends and pays the new one.
    const next = quote({ amount: 53, lines: [...quote().lines, { kind: "overage", entry: "connect", periodStart: "2026-11-02T00:00:00.000Z", periodEnd: "2026-12-02T00:00:00.000Z", minutes: 20, amount: 4 }] });
    for (const answer of [{ status: 409, body: { error: "amount_changed", ...next } }, { status: 200, body: { ...next, url: PAY } }]) {
      const { flow, left, sent } = flowOf([{ status: 200, body: quote() }, answer, { status: 200, body: { ...next, url: PAY } }]);
      await flow.start();
      await flow.pay();
      assert.deepEqual([left, flow.get().open, flow.get().busy, flow.get().error, flow.get().updated, flow.get().quote?.amount, flow.get().quote?.overage], [[], true, false, null, "amount", 53, [{ minutes: 20, amount: 4 }]], `${answer.status}`);
      await flow.pay();
      assert.deepEqual([left, sent[2].body.expected], [[PAY], { amount: 53, currency: "EUR", minutes: 500 }], `${answer.status}: the second click agrees to the new amount`);
    }
    // Same total, fewer minutes: shown too, with its own sentence.
    const fewer = quote({ terms: [{ ...quote().terms[0], includedMinutes: 400 }] });
    const t = flowOf([{ status: 200, body: quote() }, { status: 409, body: { error: "amount_changed", ...fewer } }]);
    await t.flow.start();
    await t.flow.pay();
    assert.deepEqual([t.left, t.flow.get().open, t.flow.get().updated, t.flow.get().quote?.plan], [[], true, "terms", { amount: 49, minutes: 400 }]);
    for (const l of VOX_LOCALES) assert.notEqual(VOX_MESSAGES[l].Vox.account.billing.order.dialog.updated, VOX_MESSAGES[l].Vox.account.billing.order.dialog.updatedTerms);
    // Closed while the route answers: the dialog does not come back by itself.
    const c = flowOf([{ status: 200, body: quote() }, { status: 409, body: { error: "amount_changed", ...next } }]);
    await c.flow.start();
    const paying = c.flow.pay();
    c.flow.close();
    await paying;
    assert.deepEqual([c.left, c.flow.get().open, c.flow.get().busy], [[], false, false]);
  }
  {
    // Closed while the order is being created: the owner stays.
    const { flow, left } = flowOf([{ status: 200, body: quote() }, { status: 200, body: { ...quote(), url: PAY } }]);
    await flow.start();
    const paying = flow.pay();
    flow.close();
    await paying;
    assert.deepEqual([left, flow.get().open, flow.get().busy], [[], false, false], "closed meanwhile → nobody leaves");
    await flow.pay();
    assert.deepEqual(left, [], "no payment from a closed dialog");
  }
  const REFUSALS: [Reply, string][] = [
    [{ status: 409, body: { error: "free_unlimited" } }, "free_unlimited"],
    [{ status: 409, body: { error: "overage_currency_pending", currency: "ILS", amount: 12.5 } }, "overage_currency"],
    [{ status: 409, body: { error: "order_pending" } }, "pending"],
    [{ status: 409, body: { error: "product_unavailable" } }, "closed"],
    [{ status: 400, body: { error: "product_orders_disabled" } }, "closed"],
    [{ status: 401, body: { error: "unauthorized" } }, "signed_out"],
    [{ status: 429, body: { error: "too_many_payment_attempts" } }, "too_many"],
    [{ status: 429, body: { error: "too_many_payment_attempts", limit: "day" } }, "too_many_today"],
    [{ status: 429, body: { error: "rate_limited" } }, "general"],
    [{ status: 409, body: { error: "wrong_site" } }, "general"],
    // What a page opened before this change gets (it sends no `expected`), and a quote that can't be read.
    [{ status: 400, body: { error: "expected_required" } }, "general"],
    [{ status: 409, body: { error: "amount_changed", amount: 53 } }, "general"],
    [{ status: 409, body: { error: "amount_out_of_range" } }, "general"],
    [{ status: 503, body: { error: "x" } }, "general"],
    [{ status: 500, body: null }, "general"],
    [{ status: 200, body: { amount: 49 } }, "general"],
    ["throw", "general"],
  ];
  for (const [reply, kind] of REFUSALS) {
    for (const replies of [[reply], [{ status: 200, body: quote() }, reply]] as Reply[][]) {
      const { flow, left } = flowOf(replies);
      await flow.start();
      if (replies.length === 2) await flow.pay();
      const s = flow.get();
      assert.deepEqual([s.error?.kind, s.open, s.busy, left], [kind, false, false, []], `${JSON.stringify(reply)} → ${kind}`);
      for (const l of VOX_LOCALES) assert.ok((VOX_MESSAGES[l].Vox.account.billing.order.error as Record<string, string>)[kind].length > 10, `${l} ${kind}: its sentence`);
    }
  }
  assert.deepEqual(voxOrderError(409, { error: "overage_currency_pending", currency: "ILS", amount: 12.5 }), { kind: "overage_currency", amount: 12.5, currency: "ILS" });
  for (const url of ["javascript:alert(1)", "http://pay.example.test/", "/fr", "", 3, undefined]) assert.equal(voxPaymentUrl({ url }), null, `${String(url)}: not a payment page`);
  // A line this page cannot name is never hidden inside a total.
  assert.equal(voxOrderQuote(quote({ lines: [...quote().lines, { kind: "addon", product: "sales", period: "monthly", amount: 10 }] })), null);
  assert.equal(voxOrderQuote(quote({ changes: [{ product: "connect", field: "price", from: 39, to: 49 }] }))?.changed, true);
  console.log("  ✓ preview first, one request per click, a changed amount shown before it is paid, every refusal worded");
  console.log("vox-order-page: all passed");
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
