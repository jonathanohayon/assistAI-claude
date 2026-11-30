// SITE10: the ONE opening of the outbound call centre to a non-admin. PURE
// (client-safe imports only), so the API gate (lib/campaigns/plan-gate.ts
// loadOutboundCampaignsAccess) and the dashboard menu's sales gate
// (lib/product-gates.ts) ask the same rule.
//
// True only for an account whose users.site is "leads", while the leads site
// is open (SITES_LIVE names it, lib/sites-live.ts), that holds the sales
// product (its users.products record, or an active sales trial: the
// `entries` of accountProducts). A reception or vox account is NEVER opened
// here, whatever its plan or products, and the plan matrix is not involved:
// reception plans stay forced off (lib/plan-features.ts featuresForPlan).

import { siteAllows } from "@/lib/site-offers";
import { siteOpen } from "@/lib/sites-live";

export function leadsCampaignsAccess(
  account: { site: string | null | undefined; entries: readonly string[] },
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    account.site === "leads" &&
    siteOpen("leads", env) &&
    siteAllows(account.site, "sales", env) &&
    account.entries.includes("sales")
  );
}
