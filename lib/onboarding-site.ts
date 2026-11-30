// SITE6 + SITE10: which onboarding each account gets. Pure.
//
// The reception onboarding (the /onboarding wizard and POST
// /api/onboarding/provision, which BUYS a Twilio number) is for a reception
// account only. A vox account buys nothing at sign-up: its number is taken
// when its first agent is added (B5). A leads account has its own SHORT path
// (SITE10): no number purchase at all (a leads account never gets an inbound
// reception route), straight to the campaigns dashboard. An unknown /
// missing value reads as reception (lib/site-url.ts accountSite), so with
// SITE_HOSTS unset (every account is reception) nothing changes.

import { isSite, type Site } from "@/lib/sites";

function siteOf(raw: string | null | undefined): Site {
  return isSite(raw) ? raw : "reception";
}

/** Where the leads onboarding lands: the campaigns dashboard (Centre d'appels), unlocalised. */
export const LEADS_ONBOARDING_NEXT = "/dashboard/sales";

/**
 * POST /api/onboarding/provision never buys a number for this account
 * (vox: 409 wrong_site; leads: its short path, 200 with no number).
 */
export function onboardingPurchaseRefused(rawSite: string | null | undefined): boolean {
  return siteOf(rawSite) !== "reception";
}

/**
 * What POST /api/onboarding/provision answers for this account, BEFORE any
 * Twilio / LiveKit call: "purchase" (reception, today's route), "leads" (the
 * short path: 200, no number, next = LEADS_ONBOARDING_NEXT), "refused"
 * (vox: 409 wrong_site).
 */
export function onboardingProvisionFor(rawSite: string | null | undefined): "purchase" | "leads" | "refused" {
  const site = siteOf(rawSite);
  if (site === "reception") return "purchase";
  return site === "leads" ? "leads" : "refused";
}

/** The body of the leads short path's answer (what a screen needs: no number, where to go next). */
export function leadsOnboardingBody(): { ok: true; site: "leads"; phoneNumber: null; next: string } {
  return { ok: true, site: "leads", phoneNumber: null, next: LEADS_ONBOARDING_NEXT };
}

/**
 * What the /onboarding page does for this account: "wizard" (reception,
 * today's page), "vox" (redirect to the vox site), "leads" (redirect to the
 * campaigns dashboard, LEADS_ONBOARDING_NEXT).
 */
export function onboardingPageFor(rawSite: string | null | undefined): "wizard" | "vox" | "leads" {
  const site = siteOf(rawSite);
  if (site === "vox") return "vox";
  if (site === "leads") return "leads";
  return "wizard";
}
