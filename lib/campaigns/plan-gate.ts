// Server-side gate for the outbound call centre (campaigns + outbound agents).
// SERVER-ONLY. The SAME rule as the UI (the /dashboard/campaigns page, the
// nav tab and the config tile): an admin always; SITE10: a leads account
// holding the sales product while leads is live (leadsCampaignsAccess);
// otherwise the session user's plan must have `outbound_campaigns`
// (lib/plan-features.ts, which forces it off for every plan since the
// 2026-11 grid). The page and the API
// both call loadOutboundCampaignsAccess, so they cannot disagree.
//
// Whose plan: the SESSION user's. A non-admin can only act on their own
// account (?asUserId is refused for them by resolveTargetUserId), and an
// admin bypasses, including when acting for a tenant via ?asUserId.

import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { canUseOutboundCampaigns, featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { accountProducts } from "@/lib/products";
import { leadsCampaignsAccess } from "@/lib/campaigns/leads-access";
import { WRONG_SITE } from "@/lib/site-offers";
import { newResourceRefused } from "@/lib/sites-live";

export const OUTBOUND_FEATURE = "outbound_campaigns" as const;

/** Access to the outbound call centre for a signed-in user id. */
export async function loadOutboundCampaignsAccess(
  userId: string,
): Promise<{ isAdmin: boolean; enabled: boolean }> {
  const [me] = await db
    .select({ role: users.role, subscriptionPlan: users.subscriptionPlan, site: users.site })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const isAdmin = me?.role === "admin";
  if (isAdmin) return { isAdmin, enabled: true };
  // SITE10: a leads account holding sales (leadsCampaignsAccess). Read only
  // for a leads row, so a reception / vox account costs no extra query.
  if (me?.site === "leads") {
    const { entries } = await accountProducts(userId);
    if (leadsCampaignsAccess({ site: me.site, entries })) return { isAdmin, enabled: true };
  }
  const features = featuresForPlan(await getPlanFeatureMatrix(), me?.subscriptionPlan);
  return { isAdmin, enabled: canUseOutboundCampaigns(isAdmin, features) };
}

/** The 403 body a tenant without the feature gets. */
export function planFeatureRequired(): NextResponse {
  return NextResponse.json(
    { error: "plan_feature_required", feature: OUTBOUND_FEATURE },
    { status: 403 },
  );
}

/**
 * Call AFTER the route's own 401/403 scope checks. Returns the 403 response
 * to send, or null when the session user may use the call centre.
 * Fails closed: no session → 401 (routes answer that themselves first).
 */
export async function outboundCampaignsGate(): Promise<NextResponse | null> {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { enabled } = await loadOutboundCampaignsAccess(session.user.id);
  return enabled ? null : planFeatureRequired();
}

/**
 * SITE11: once leads is live (SITES_LIVE), a reception non-admin account
 * creates no NEW campaign and no NEW outbound agent (409 wrong_site, nothing
 * written): sales moved to leads. Existing outbound agents stay editable. Its existing campaigns keep every other route (edit, contacts,
 * start / pause, test call) and the dispatcher never asks this, so a running
 * campaign keeps dialling exactly as before. `userId` = the TARGET account
 * (an admin's ?asUserId: the tenant's). Returns null when allowed.
 */
export async function newCampaignSiteRefusal(userId: string): Promise<NextResponse | null> {
  const [account] = await db.select({ site: users.site, role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!account || !newResourceRefused(account, "sales")) return null;
  return NextResponse.json(WRONG_SITE, { status: 409 });
}
