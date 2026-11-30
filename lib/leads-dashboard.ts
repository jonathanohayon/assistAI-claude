// SITE10: the data the leads dashboard screens read (tamaraHenry builds them
// later). SERVER-ONLY (lib/db through lib/product-gates.ts).
//
//   dispatchMode  "off" | "dry" | "on", from CAMPAIGN_DISPATCH
//                 (lib/campaigns/dispatch-mode.ts): a page CAN say "aperçu"
//                 honestly while campaigns do not dial (off / dry). Only the
//                 mode reaches the browser, never the env var.
//   nav           the menu blocks of the account (lib/dashboard-nav.ts
//                 navBlocks with its site): the sales family only, plus
//                 billing and settings; never a reception or Connect tile.
//   sales         the sales entry's menu state (owned / preview + CTA).
//   trial         the ONE leads trial (lib/trial.ts SITE_TRIAL_RULES): its
//                 terms from the trial module's constants (siteTrialTerms,
//                 never hard-coded: 7 days / 30 outbound minutes) and the
//                 account's sales trial state (accountProducts().trials.sales).

import { eq } from "drizzle-orm";

import { dispatchMode, type DispatchMode } from "@/lib/campaigns/dispatch-mode";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { navBlocks, type NavBlock } from "@/lib/dashboard-nav";
import { resolveDoor } from "@/lib/door";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { accountProductNav } from "@/lib/product-gates";
import type { ProductEntryState } from "@/lib/product-menu";
import { siteTrialTerms } from "@/lib/trial";
import type { TrialCtaTrial } from "@/lib/trial-cta";

export type LeadsDashboardData = {
  site: "leads";
  dispatchMode: DispatchMode;
  sales: ProductEntryState;
  nav: NavBlock[];
  trial: { terms: { days: number; minutes: number }; sales: TrialCtaTrial };
};

/** The leads dashboard data of ONE account, or null when it is not a leads account (or does not exist). */
export async function leadsDashboardData(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<LeadsDashboardData | null> {
  const [u] = await db
    .select({ role: users.role, subscriptionPlan: users.subscriptionPlan, site: users.site, door: users.door })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u || u.site !== "leads") return null;
  const features = featuresForPlan(await getPlanFeatureMatrix(), u.subscriptionPlan);
  const nav = await accountProductNav(userId, u.role, features, u.site);
  return {
    site: "leads",
    dispatchMode: dispatchMode(env),
    sales: nav.menu.sales,
    nav: navBlocks(resolveDoor(u.door ?? null), nav.menu, null, nav.trials, u.site, nav.moved),
    trial: { terms: siteTrialTerms(u.site), sales: nav.trials.sales },
  };
}
