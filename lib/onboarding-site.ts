// SITE6: which accounts the reception onboarding (the /onboarding wizard and
// POST /api/onboarding/provision, which BUYS a Twilio number) is for. Pure.
//
// Only a reception account. A vox account buys nothing at sign-up: its number
// is taken when its first agent is added (B5). A leads account has no
// onboarding of its own yet (TODO("SITE10")). An unknown / missing value
// reads as reception (lib/site-url.ts accountSite), so with SITE_HOSTS unset
// (every account is reception) nothing changes.

import { isSite, type Site } from "@/lib/sites";

function siteOf(raw: string | null | undefined): Site {
  return isSite(raw) ? raw : "reception";
}

/** POST /api/onboarding/provision refuses this account (409 wrong_site). */
export function onboardingPurchaseRefused(rawSite: string | null | undefined): boolean {
  return siteOf(rawSite) !== "reception";
}

/**
 * What the /onboarding page does for this account: "wizard" (reception,
 * today's page), "vox" (redirect to the vox site), "not_found" (leads).
 */
export function onboardingPageFor(rawSite: string | null | undefined): "wizard" | "vox" | "not_found" {
  const site = siteOf(rawSite);
  if (site === "vox") return "vox";
  if (site === "leads") return "not_found";
  return "wizard";
}
