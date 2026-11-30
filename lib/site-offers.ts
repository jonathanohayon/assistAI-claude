// One product family per site (VP decisions, 30/11). PURE, client-safe.
//
// THE rule every grant path asks before it gives an account a plan, a
// product trial or a product order: siteAllows(account's users.site, offer).
// A refusal is 409 { error: "wrong_site" }, before anything is written and
// before any HYP / Twilio / e-mail call. The paths that ask it are listed in
// GRANT_PATHS_USING_SITE_RULE and pinned by a source guard
// (scripts/tests/site-offers.test.ts): a new grant path that skips the rule
// fails it.
//
//   vox       → Connect only;
//   leads     → sales only (no reception plan, no reception product, no Connect);
//   reception → everything, MINUS each family whose own site is live
//               (SITE11, lib/sites-live.ts movedOffReception: SITES_LIVE
//               naming vox drops "connect", naming leads drops "sales",
//               independently). SITES_LIVE unset → everything, as before.
//
// Only NEW grants are refused. An account that already holds an offer its
// site no longer allows (test data only) keeps reading it: entitlement and
// every read path are untouched.
//
// An unknown / missing users.site reads as reception (the column default,
// lib/site-url.ts accountSite), so with every account on reception nothing
// changes.

import { isSite, type Site } from "./sites";
import { isMovedOffer, movedOffReception } from "./sites-live";
import { entryOf, type Product, type ProductEntry } from "./product-values";

/** A product family: the three dashboard entries (reception_multi is reception). */
export type Offer = ProductEntry;

export const SITE_OFFERS: Readonly<Record<Site, readonly Offer[]>> = Object.freeze({
  // reception: the BASE list; siteAllows takes away what has moved (SITE11).
  reception: Object.freeze(["reception", "sales", "connect"] as const),
  leads: Object.freeze(["sales"] as const),
  vox: Object.freeze(["connect"] as const),
});

/** The error body of a refusal (status 409). */
export const WRONG_SITE = Object.freeze({ error: "wrong_site" as const });

function siteOf(raw: string | null | undefined): Site {
  return isSite(raw) ? raw : "reception";
}

type Env = Record<string, string | undefined>;

/**
 * The offers an account of this users.site may be GIVEN right now: the
 * site's SITE_OFFERS, and for reception minus what has moved to a live
 * sister site (SITE11).
 */
export function siteOffersNow(rawSite: string | null | undefined, env: Env = process.env): Offer[] {
  const site = siteOf(rawSite);
  return SITE_OFFERS[site].filter((o) => !(site === "reception" && isMovedOffer(o) && movedOffReception(o, env)));
}

/** Whether an account of this users.site may be GIVEN this offer (a new grant). */
export function siteAllows(rawSite: string | null | undefined, offer: Offer, env: Env = process.env): boolean {
  return siteOffersNow(rawSite, env).includes(offer);
}

/** The family of a catalogue product (reception_multi → reception). */
export function offerOfProduct(p: Product): Offer {
  return entryOf(p);
}

/**
 * The family of a subscription plan key (users.subscription_plan,
 * payment_orders.plan_key): every plan key (whatsapp, global, premium,
 * permanence, …) is a RECEPTION plan; sales and connect have no plan key yet
 * (lib/order-lines.ts BASE_PLAN_KEY).
 */
export function offerOfPlan(planKey: string): Offer {
  void planKey; // every key today; the parameter names what is classified
  return "reception";
}

/**
 * Whether this account may be given every one of these products.
 * SITE11: `held` = the products the account ALREADY holds (its users.products
 * record). A held product whose family moved off reception (Connect once vox
 * is live, sales once leads is live) is not a new grant: re-ordering it (a
 * renewal, a period change) passes. Only a reception account is concerned;
 * every other refusal is unchanged. Omitted = [] (today's rule).
 */
export function siteAllowsProducts(
  rawSite: string | null | undefined,
  products: readonly Product[],
  env: Env = process.env,
  held: readonly Product[] = [],
): boolean {
  return products.every((p) => {
    const offer = offerOfProduct(p);
    if (siteAllows(rawSite, offer, env)) return true;
    return held.includes(p) && siteOf(rawSite) === "reception" && isMovedOffer(offer) && movedOffReception(offer, env);
  });
}

/**
 * Every grant path that asks the rule (file → what it grants). The source
 * guard checks each file calls siteAllows / siteAllowsProducts (directly or
 * through the helper named here), and that no other route writes
 * subscription_plan / scheduled_plan / account_product_trials without being
 * listed.
 */
export const GRANT_PATHS_USING_SITE_RULE: Readonly<Record<string, string>> = Object.freeze({
  "app/api/dashboard/hyp/create-payment/route.ts": "tenant legacy plan checkout (PLAN_CHECKOUT)",
  "lib/order-create.ts": "tenant product order (create-payment products body, PRODUCT_ORDERS)",
  "app/api/dashboard/subscription/schedule-change/route.ts": "tenant plan change (scheduled downgrade)",
  "app/api/admin/users/[userId]/route.ts": "admin PATCH plan",
  "app/api/admin/internal-set-subscription/route.ts": "internal (ops) plan set",
  "lib/product-trial-decision.ts": "product trial start, tenant + admin ?asUserId (POST /api/dashboard/products/trial), and the startable flag",
  "lib/auth/provision-tenant.ts": "the sign-up door trial",
  "lib/admin/account-site-rules.ts": "admin number / demo account (reception resources)",
});
