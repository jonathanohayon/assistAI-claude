// SITE8: what an admin may attach to an account, by the ACCOUNT's site (never
// by the admin's own host). Pure. The admin applies the same site rules as
// the account itself (SITE6, lib/onboarding-site.ts):
//   - a manual number (POST /api/admin/numbers) is reception's resource: the
//     reception onboarding is the only path that gives an account a plain
//     phone_numbers row; a vox number comes with an agent (B5 claims), leads
//     has no number path yet (TODO("SITE10")). Any other site → 409 wrong_site;
//   - the home-page demo account (POST /api/admin/demo-user) answers on
//     aitamara.com's home page, reception's: any other site → 409 wrong_site.
// An unknown / missing users.site reads as reception (the column default),
// so with every account on reception nothing changes.

import { onboardingPurchaseRefused } from "@/lib/onboarding-site";
import { accountSite } from "@/lib/site-url";

/** The error body of a refusal (status 409). */
export const WRONG_SITE = { error: "wrong_site" } as const;

/** POST /api/admin/numbers refuses this account (409 wrong_site). */
export function adminNumberAssignRefused(rawSite: string | null | undefined): boolean {
  return onboardingPurchaseRefused(rawSite);
}

/** POST /api/admin/demo-user refuses this account as the home-page demo (409 wrong_site). */
export function adminDemoAccountRefused(rawSite: string | null | undefined): boolean {
  return accountSite(rawSite) !== "reception";
}
