// SERVER-ONLY: the inputs of lib/product-menu.ts, read where they are
// computed today. Only the resulting menu (owned / preview + CTA) reaches the
// browser; no env var name or value does.
//
//   entitlement = lib/products.ts accountProducts(userId) (reads users.products,
//                 else the grandfathered rules);
//   sales gate  = campaign dispatch is on (CAMPAIGN_DISPATCH, lib/campaigns/
//                 dispatch-mode.ts) AND the account may use the outbound call
//                 centre (lib/outbound-access.ts: admin, or the plan feature);
//   connect gate = "Ask your agent" is on for the account (CLIENT_AGENT,
//                 lib/tools/client-agent-switch.ts).

import { eq } from "drizzle-orm";

import { dispatchMode } from "@/lib/campaigns/dispatch-mode";
import { leadsCampaignsAccess } from "@/lib/campaigns/leads-access";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { canUseOutboundCampaigns } from "@/lib/outbound-access";
import { featuresForPlan, type PlanFeatures } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import type { Entitlement } from "@/lib/product-entitlement";
import { productMenu, type ProductGates, type ProductMenu } from "@/lib/product-menu";
import { PRODUCT_TRIAL_DAYS, PRODUCT_TRIAL_MINUTES } from "@/lib/product-trials";
import { accountProducts } from "@/lib/products";
import { movedOffAccountSite } from "@/lib/sites-live";
import { reportHalfConfiguredSites } from "@/lib/sites-live-alert";
import type { TrialCtaTrial } from "@/lib/trial-cta";
import type { ProductEntry } from "@/lib/product-values";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";

type Env = Record<string, string | undefined>;

export function productGates(
  accountIsAdmin: boolean,
  features: Partial<PlanFeatures> | null | undefined,
  env: Env = process.env,
  /**
   * SITE10: the account's site and entitlement. A leads account holding
   * sales (lib/campaigns/leads-access.ts, the API gate's own rule) has the
   * sales gate ON whatever CAMPAIGN_DISPATCH says: its campaigns workspace is
   * real in off / dry too (nothing dials; the page reads `dispatchMode`,
   * lib/leads-dashboard.ts, to say "aperçu"). Omitted (every other caller) or
   * any other site: today's gate, unchanged.
   */
  leads?: { site: string | null | undefined; entries: readonly string[] },
): ProductGates {
  return {
    sales: (leads !== undefined && leadsCampaignsAccess(leads, env)) || (dispatchMode(env) === "on" && canUseOutboundCampaigns(accountIsAdmin, features)),
    connect: clientAgentEnabled(clientAgentMode(env), accountIsAdmin),
  };
}

/** The menu from an entitlement already loaded (pure given `env`; unit-tested). */
export function menuFor(
  entitlement: Pick<Entitlement, "entries">,
  role: string | null | undefined,
  features: Partial<PlanFeatures> | null | undefined,
  env: Env = process.env,
  /** SITE10: the account's users.site (omitted = today's gates). */
  site?: string | null,
): ProductMenu {
  const isAdmin = role === "admin";
  const leads = site === "leads" ? { site, entries: entitlement.entries } : undefined;
  return productMenu({ entitlement, gates: productGates(isAdmin, features, env, leads), isAdmin });
}

/**
 * The menu of ONE account: the signed-in user, or the TARGET tenant of the
 * admin view (its own id, role and features, never the admin's).
 */
export async function accountProductMenu(
  userId: string,
  role: string | null | undefined,
  features: Partial<PlanFeatures> | null | undefined,
  /** SITE10: the account's users.site (omitted = today's gates). */
  site?: string | null,
): Promise<ProductMenu> {
  return (await accountProductNav(userId, role, features, site)).menu;
}

/**
 * The menu AND the per-product trials of one account, from ONE
 * accountProducts read: what the layouts pass to navBlocks, so the sidebar
 * badge follows the header's decision (lib/trial-cta.ts).
 */
export async function accountProductNav(
  userId: string,
  role: string | null | undefined,
  features: Partial<PlanFeatures> | null | undefined,
  /** SITE10: the account's users.site (the layouts pass the row's; omitted = today's gates). */
  site?: string | null,
): Promise<{ menu: ProductMenu; trials: Record<ProductEntry, TrialCtaTrial>; moved: ProductEntry[] }> {
  const products = await accountProducts(userId);
  // SITE11: a live site without a host is reported (fire-and-forget, deduped daily).
  void reportHalfConfiguredSites();
  return { menu: menuFor(products, role, features, process.env, site), trials: products.trials, moved: movedEntries(site) };
}

/**
 * SITE11: the product entries that have moved off this account's site
 * (lib/sites-live.ts movedOffAccountSite: a reception account, once vox /
 * leads is in SITES_LIVE). What navBlocks drops unless owned, and what the
 * tenant product pages answer 404 for. [] for leads / vox accounts and
 * while SITES_LIVE names neither.
 */
export function movedEntries(site: string | null | undefined, env: Env = process.env): ProductEntry[] {
  return (["connect", "sales"] as const).filter((e) => movedOffAccountSite(site, e, env));
}

/** SITE11: whether a tenant product page is gone for this account (moved and not owned). */
export function productPageMoved(menu: ProductMenu, moved: readonly ProductEntry[], entry: ProductEntry): boolean {
  return moved.includes(entry) && menu[entry].state !== "owned";
}

/** The per-product trial terms stated under "Essayer gratuitement" (lib/product-trials.ts). */
export const PRODUCT_TRIAL_TERMS: { days: number; minutes: number } = {
  days: PRODUCT_TRIAL_DAYS,
  minutes: PRODUCT_TRIAL_MINUTES,
};

/** What a product page needs to pick its header: the menu, the notify-me requests, the trials. */
export type ProductPageState = {
  menu: ProductMenu;
  /** The entries the account asked to be told about ("Prévenez-moi"), from accountProducts. */
  notifyRequested: ProductEntry[];
  /**
   * accountProducts.trials, read through the narrow lib/trial-cta.ts type
   * (its `startable` is the BE's start decision; absent = not startable).
   */
  trials: Record<ProductEntry, TrialCtaTrial>;
  trialTerms: { days: number; minutes: number };
  /** SITE11: the entries moved off the account's site (movedEntries); [] while nothing moved. */
  moved: ProductEntry[];
};

/**
 * The menu of an account from its id alone (role and plan features loaded
 * here), plus its notify-me requests and per-product trials: what a product page uses to pick its
 * preview header, with ONE accountProducts read and no client fetch.
 */
export async function loadProductPage(userId: string): Promise<ProductPageState> {
  const products = await accountProducts(userId);
  const { menu, site } = await menuAndSiteForAccount(userId, products);
  return {
    menu,
    notifyRequested: products.notifyRequested,
    trials: products.trials,
    trialTerms: PRODUCT_TRIAL_TERMS,
    moved: movedEntries(site),
  };
}

/**
 * The menu of an account whose entitlement is already loaded: its OWN role
 * and plan features are read here (for an admin's ?asUserId, the target's,
 * never the admin's), exactly as the dashboard and admin layouts pass them.
 */
export async function menuForAccount(
  userId: string,
  entitlement: Pick<Entitlement, "entries">,
  env: Env = process.env,
): Promise<ProductMenu> {
  return (await menuAndSiteForAccount(userId, entitlement, env)).menu;
}

async function menuAndSiteForAccount(
  userId: string,
  entitlement: Pick<Entitlement, "entries">,
  env: Env = process.env,
): Promise<{ menu: ProductMenu; site: string | null | undefined }> {
  const [u] = await db
    .select({ role: users.role, subscriptionPlan: users.subscriptionPlan, site: users.site })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const features = featuresForPlan(await getPlanFeatureMatrix(), u?.subscriptionPlan);
  return { menu: menuFor(entitlement, u?.role, features, env, u?.site), site: u?.site };
}
