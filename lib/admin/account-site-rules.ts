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
// Both are reception resources, so both ask the ONE site rule
// (lib/site-offers.ts siteAllows(site, "reception")): reception only today,
// the same answers as before.

import { siteAllows, WRONG_SITE } from "@/lib/site-offers";

/** The error body of a refusal (status 409). */
export { WRONG_SITE };

/** POST /api/admin/numbers refuses this account (409 wrong_site). */
export function adminNumberAssignRefused(rawSite: string | null | undefined): boolean {
  return !siteAllows(rawSite, "reception");
}

/** POST /api/admin/demo-user refuses this account as the home-page demo (409 wrong_site). */
export function adminDemoAccountRefused(rawSite: string | null | undefined): boolean {
  return !siteAllows(rawSite, "reception");
}
