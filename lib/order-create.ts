// create-payment, multi-line body (P4): `{ products: { base, addons }, period, locale }`.
// SERVER-ONLY (lib/db). The legacy `{ plan, period, locale }` body never
// reaches this file: app/api/dashboard/hyp/create-payment/route.ts keeps its
// own code path, unchanged.
//
// The server computes EVERYTHING: the lines from the catalogue, the overage
// lines from the account's own calls, the sum. Any amount or line sent by the
// client is ignored (only `products`, `period` and `locale` are read; `expected`
// is compared, never used).
//
// Overage and concurrency: overage lines are computed against PAID orders
// only. A pending order reserves nothing: two orders can carry the same
// overage line (one at a time since lib/order-pending.ts); the callback re-checks under a lock
// on the user row and refuses to record the same (entry, periodStart) twice
// (lib/order-activation.ts). An order created after a payment recomputes,
// so it no longer carries what that payment billed.
//
// Terms snapshot (lib/order-terms.ts): each base / add-on line is stored
// with the terms it is sold with; the response keeps `lines` in its P4 shape
// and adds `terms` (per base / add-on line) and `changes` (against the
// previous PAID multi-line order). `preview: true` returns the same body
// without creating anything (no order, no event, no lock, no HYP call).
//
// Currency lock (VP decision iii): an overage line is always priced in its
// period's own currency and rate. A currency switch is refused while one is
// pending: 409 { error: "overage_currency_pending", currency, amount } (the
// pending period's currency and the overage total in it; no message, the
// copy is the payment page's). Preview included. Nothing written, HYP
// never called.
//
// What the customer agreed to (lib/order-expected.ts): « Payer » sends
// `expected` = the total, its currency and the plan's minutes, as shown. The
// server compares them with what it has just computed, in whole cents, BEFORE
// it creates anything: a difference → 409 { error: "amount_changed" } + the
// preview's fields (the new quote), no order, no event, no lock, no HYP call.
// Required on vox (400 expected_required), optional elsewhere. Never a source
// of the amount. The checks' order: session and switch (the route), the
// account and its products, then a payment already waiting, then `expected`.
//
// One payment at a time (lib/order-pending.ts): 409 { error: "order_pending",
// until } while a payment page given out can still be paid, preview included.

import { and, eq, gte, isNotNull, lt } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { accountSite } from "@/lib/site-url";
import { PAYMENT_BASE_ALERT, PAYMENT_BASE_UNAVAILABLE, hypReturnUrls, paymentReturnBase } from "@/lib/payment-base";

import { db } from "@/lib/db";
import { calls, campaignCalls, paymentOrders, users } from "@/lib/db/schema";
import { CURRENCY_COIN, createPaymentUrl, currencyForLocale, pageLangFor } from "@/lib/hyp";
import { logEvent } from "@/lib/logger";
import {
  MAX_ORDER_AMOUNT,
  billedOverageKeys,
  catalogueLines,
  overageCurrencyConflict,
  orderInfo,
  orderTotal,
  FREE_UNLIMITED_ORDER,
  LEADS_SALES_PLAN_KEY,
  VOX_CONNECT_PLAN_KEY,
  parseVoxOrderSelection,
  parseLeadsOrderSelection,
  parseOrderLines,
  parseOrderSelection,
  pendingOverage,
  planKeyForBase,
  withoutTerms,
  type OrderLine,
  type OrderPeriod,
  type PaidCoverage,
  type PendingOverage,
} from "@/lib/order-lines";
import { type OrderPending, closeUnopenedOrder, openOrder, orderPending } from "@/lib/order-pending";
import { orderDifference, parseOrderExpected } from "@/lib/order-expected";
import { voxFreeUnlimited } from "@/lib/free-unlimited";
import { parseProductsRecord } from "@/lib/product-entitlement";
import type { Product } from "@/lib/product-values";
import { productTitle } from "@/lib/product-titles";
import type { CatalogueCurrency, ProductCatalogue } from "@/lib/product-catalogue";
import { getProductCatalogue } from "@/lib/products";
import { siteAllowsProducts, WRONG_SITE } from "@/lib/site-offers";
import { linesTerms, previousPaidOrder, termsChanges, type QuotedTerms, type TermsChange } from "@/lib/order-terms";

export type ProductsOrderBody = { products?: unknown; period?: unknown; locale?: unknown; preview?: unknown; expected?: unknown };

/** What the payment page shows: P4's fields, plus the terms and the changes. */
export type ProductsOrderQuote = {
  amount: number;
  currency: "EUR" | "ILS";
  /** P4's shape (no terms inside). */
  lines: OrderLine[];
  /** The terms of each base / add-on line, in line order. */
  terms: QuotedTerms[];
  /** What differs from the previous PAID multi-line order ([] for a first order). */
  changes: TermsChange[];
};

export type ProductsOrderResult =
  | { status: 200; body: ProductsOrderQuote & { url: string } }
  | { status: 200; body: ProductsOrderQuote & { preview: true } }
  | { status: 409; body: ProductsOrderQuote & { error: "amount_changed" } }
  | { status: 409; body: { error: "overage_currency_pending"; currency: CatalogueCurrency; amount: number } }
  | { status: 409; body: OrderPending }
  | { status: 400 | 404 | 409 | 503; body: { error: string } };

/** A PAID multi-line order of an account: its lines, row currency and paid time. */
export type PaidOrder = { lines: OrderLine[]; currency: string; paidAt: Date | null };

/** Every PAID multi-line order of an account (legacy orders have no lines and are skipped). */
export async function paidOrders(userId: string, exec: Pick<typeof db, "select"> = db): Promise<PaidOrder[]> {
  const rows = await exec
    .select({ products: paymentOrders.products, currency: paymentOrders.currency, paidAt: paymentOrders.paidAt })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "paid"), isNotNull(paymentOrders.products)));
  const out: PaidOrder[] = [];
  for (const r of rows) {
    const lines = parseOrderLines(r.products);
    if (lines) out.push({ lines, currency: r.currency, paidAt: r.paidAt });
  }
  return out;
}

/** The lines of every PAID multi-line order of an account (legacy orders have none). */
export async function paidOrderLines(userId: string, exec: Pick<typeof db, "select"> = db): Promise<OrderLine[][]> {
  return (await paidOrders(userId, exec)).map((o) => o.lines);
}

/**
 * PURE: the payment page's view of new lines. `terms` from the lines'
 * snapshot; `changes` against the previous PAID multi-line order (latest
 * paidAt), whose lines without a snapshot are read from the live catalogue
 * in that order's own currency (their price = the amount paid).
 */
export function orderQuote(opts: {
  lines: readonly OrderLine[];
  amount: number;
  currency: "EUR" | "ILS";
  paid: readonly PaidOrder[];
  catalogue: ProductCatalogue;
}): ProductsOrderQuote {
  const prev = previousPaidOrder(opts.paid);
  const prevCurrency: CatalogueCurrency = prev?.currency === "ILS" ? "ILS" : "EUR";
  const terms = linesTerms(opts.lines);
  return {
    amount: opts.amount,
    currency: opts.currency,
    lines: withoutTerms(opts.lines),
    terms,
    changes: termsChanges(prev ? linesTerms(prev.lines, { catalogue: opts.catalogue, currency: prevCurrency }) : null, terms),
  };
}

/** The paid coverages (base line bounds) among paid orders' lines. */
export function coveragesOf(paid: OrderLine[][]): PaidCoverage[] {
  const out: PaidCoverage[] = [];
  for (const lines of paid) {
    const b = lines[0];
    if (b.kind !== "base" || !b.periodStart || !b.periodEnd) continue;
    out.push({
      start: new Date(b.periodStart),
      end: new Date(b.periodEnd),
      period: b.period,
      base: b.product,
      addons: lines.flatMap((l) => (l.kind === "addon" ? [l.product] : [])),
    });
  }
  return out;
}

/**
 * The unbilled overage of an account, each line in its period's currency
 * (record holders only; [] otherwise). `currency` (the new order's) is only
 * the fallback for a period no paid order covers.
 */
export async function pendingOverageFor(opts: {
  userId: string;
  products: unknown;
  currency: "EUR" | "ILS";
  now: Date;
  /** The account's paid orders, when the caller already read them. */
  paid?: PaidOrder[];
  catalogue?: ProductCatalogue;
}): Promise<PendingOverage[]> {
  // Grandfathered accounts (no valid record) are never billed overage.
  if (!parseProductsRecord(opts.products)) return [];
  const orders = opts.paid ?? (await paidOrders(opts.userId));
  const paid = orders.map((o) => o.lines);
  const coverages = coveragesOf(paid).filter((c) => c.start.getTime() < opts.now.getTime());
  if (coverages.length === 0) return [];
  const from = new Date(Math.min(...coverages.map((c) => c.start.getTime())));
  const to = new Date(Math.min(opts.now.getTime(), Math.max(...coverages.map((c) => c.end.getTime()))));
  const [callRows, campaignRows] = await Promise.all([
    db
      .select({ durationSeconds: calls.durationSeconds, product: calls.product, createdAt: calls.createdAt })
      .from(calls)
      .where(and(eq(calls.userId, opts.userId), gte(calls.createdAt, from), lt(calls.createdAt, to))),
    db
      .select({ durationSeconds: campaignCalls.durationSeconds, createdAt: campaignCalls.createdAt })
      .from(campaignCalls)
      .where(and(eq(campaignCalls.userId, opts.userId), gte(campaignCalls.createdAt, from), lt(campaignCalls.createdAt, to))),
  ]);
  return pendingOverage({
    coverages,
    calls: callRows,
    campaignCalls: campaignRows,
    catalogue: opts.catalogue ?? (await getProductCatalogue()),
    currency: opts.currency,
    // Each finished period at ITS pinned terms and currency (lib/order-terms.ts).
    paidOrders: orders,
    billed: billedOverageKeys(paid),
    now: opts.now,
  });
}

export async function createProductsOrder(
  userId: string,
  body: ProductsOrderBody,
  env: Record<string, string | undefined> = process.env,
): Promise<ProductsOrderResult> {
  const period = body.period;
  if (period !== "monthly" && period !== "annual") return { status: 400, body: { error: "invalid period" } };
  if (body.preview !== undefined && typeof body.preview !== "boolean") return { status: 400, body: { error: "invalid_preview" } };
  const preview = body.preview === true;
  const parsed = parseOrderSelection(body.products, env);
  // The 400s (shape, unknown product) answer before anything is read. A 409
  // (product_unavailable) waits for the account's site: a leads account's
  // sales base is its own rule (SITE10, below).
  if (!parsed.ok && parsed.status !== 409) return { status: parsed.status, body: { error: parsed.error } };

  const [user] = await db
    .select({ locale: users.locale, email: users.email, displayName: users.displayName, products: users.products, site: users.site, subscriptionStatus: users.subscriptionStatus, paidUntil: users.paidUntil })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return { status: 404, body: { error: "not found" } };
  // The shape is valid here (no 400), so base / addons are catalogue products.
  const raw = body.products as { base: Product; addons: Product[] };
  // One product family per site (lib/site-offers.ts): a line the account's
  // site does not sell is refused before anything is read further, written
  // or sent to HYP (preview included).
  // SITE11: a product the account already holds is not a new grant (a
  // reception account renewing its Connect / sales once vox / leads is live).
  const held = parseProductsRecord(user.products);
  if (!siteAllowsProducts(user.site, [raw.base, ...raw.addons], env, held ? [held.base, ...held.addons] : [])) {
    return { status: 409, body: { ...WRONG_SITE } };
  }
  // SITE10: a leads account buys the sales BASE, and only while campaigns
  // can dial (CAMPAIGN_DISPATCH=on); off / dry → 409 sales_not_open, nothing
  // written, HYP never called. Every other site: today's selection.
  // B1: a vox account buys the connect BASE, only while the client agent is
  // on for every account; else 409 product_unavailable.
  const site = accountSite(user.site);
  const sel =
    site === "leads" ? parseLeadsOrderSelection(body.products, env) : site === "vox" ? parseVoxOrderSelection(body.products, env) : parsed;
  if (!sel.ok) return { status: sel.status, body: { error: sel.error } };
  // A free unlimited vox account has nothing to pay: its period ends in 2099,
  // and a payment would only add a month to that. Refused, preview included.
  if (voxFreeUnlimited({ ...user, site })) return { status: 409, body: { error: FREE_UNLIMITED_ORDER } };

  // Name and locale: the same rules as the legacy branch (kept in step).
  const fullName = (user.displayName ?? "").trim();
  const emailLocal = user.email.split("@")[0] || "Client";
  const nameParts = fullName ? fullName.split(/\s+/) : [];
  const clientName = nameParts[0] || emailLocal;
  const clientLName = nameParts.length > 1 ? nameParts.slice(1).join(" ") : undefined;
  const bodyLocale = typeof body.locale === "string" ? body.locale : undefined;
  const locale =
    bodyLocale && ["fr", "he", "en"].includes(bodyLocale)
      ? bodyLocale
      : ["fr", "he", "en"].includes(user.locale)
        ? user.locale
        : "fr";

  const currency = currencyForLocale(locale);
  const coin = CURRENCY_COIN[currency];
  const now = new Date();
  // Before any price: a waiting payment matters more than a new one.
  const waiting = await orderPending(userId, now);
  if (waiting) return { status: 409, body: waiting };
  const p: OrderPeriod = period;
  // One catalogue read: the lines, their terms and the changes agree.
  const catalogue = await getProductCatalogue();
  const paid = await paidOrders(userId);
  const pending = await pendingOverageFor({ userId, products: user.products, currency, now, paid, catalogue });
  // A currency switch while overage is pending: refused, before anything is
  // written (preview included). The overage is paid in its own currency first.
  const conflict = overageCurrencyConflict(pending, currency);
  if (conflict) return { status: 409, body: { error: "overage_currency_pending", currency: conflict.currency, amount: conflict.amount } };
  const lines: OrderLine[] = [
    ...catalogueLines(sel.selection, p, currency, catalogue),
    // Only lines in the order's currency (with mixed pending currencies, the
    // later ones wait for an order in theirs: overageCurrencyConflict).
    ...pending.filter((o) => o.currency === currency).map((o) => o.line),
  ];
  const amount = orderTotal(lines);
  if (!(amount > 0) || amount > MAX_ORDER_AMOUNT) return { status: 409, body: { error: "amount_out_of_range" } };
  // Never null here: parseOrderSelection refuses a base without a plan key.
  const planKey = site === "leads" ? LEADS_SALES_PLAN_KEY : site === "vox" ? VOX_CONNECT_PLAN_KEY : planKeyForBase(sel.selection.base);
  if (!planKey) return { status: 409, body: { error: "product_unavailable" } };
  const quote = orderQuote({ lines, amount, currency, paid, catalogue });
  // Preview: the same computation, nothing created or sent.
  if (preview) return { status: 200, body: { ...quote, preview: true } };

  // What the customer agreed to, compared before anything is created.
  if (body.expected !== undefined || site === "vox") {
    const expected = parseOrderExpected(body.expected);
    if (!expected) return { status: 400, body: { error: "expected_required" } };
    const minutes = quote.terms.find((x) => x.kind === "base")?.includedMinutes ?? null;
    if (orderDifference(expected, { amount, currency, minutes })) return { status: 409, body: { error: "amount_changed", ...quote } };
  }

  // No usable public base → refused BEFORE anything is written or sent to HYP.
  // SITE4: on the PAYER's site, so a vox payer comes back to vox.
  const base = paymentReturnBase(accountSite(user.site), env);
  if (!base) {
    void alertAdmins(PAYMENT_BASE_ALERT);
    return { status: 503, body: { error: PAYMENT_BASE_UNAVAILABLE } };
  }

  const order = await openOrder(userId, { planKey, period: p, currency, coin, expectedAmount: amount, products: lines }, now);
  if ("error" in order) return { status: 409, body: order };

  await logEvent({
    source: "web",
    event: "subscription_checkout_started",
    message: "subscription_checkout_started",
    userId,
    // Audit row (lib/events/audit-events.ts): proof only; the order's lines are on payment_orders.
    metadata: {
      orderId: order.id,
      plan: planKey,
      period: p,
      currency,
      amount,
    },
  });

  // Anti-race trial-cleanup, as the legacy branch.
  await db
    .update(users)
    .set({ deletionLockedUntil: new Date(now.getTime() + 2 * 60 * 60 * 1000) })
    .where(eq(users.id, userId));

  const { successUrl, cancelUrl } = hypReturnUrls(base, locale);
  const url = await createPaymentUrl({
    orderId: order.id,
    amount,
    coin,
    info: orderInfo(locale, productTitle(locale, sel.selection.base), lines),
    pageLang: pageLangFor(locale),
    successUrl,
    cancelUrl,
    email: user.email,
    clientName,
    clientLName,
    issueToken: process.env.HYP_TOKENS_ENABLED === "1",
  }).catch(async (e: unknown) => {
    await closeUnopenedOrder(order.id);
    throw e;
  });
  return { status: 200, body: { url, ...quote } };
}
