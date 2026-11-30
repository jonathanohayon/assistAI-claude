// SITE8: what an admin may attach to an account, by the ACCOUNT's site (never
// by the admin's own host). Pure. The admin applies the same site rules as
// the account itself (SITE6, lib/onboarding-site.ts):
//   - a manual number (POST /api/admin/numbers) is reception's resource: the
//     reception onboarding is the only path that gives an account a plain
//     phone_numbers row; a vox number comes with an agent (B5 claims). Any
//     other site → 409 wrong_site;
//   - SITE10, leads: a leads account NEVER gets an inbound reception route
//     from a number. Today a phone_numbers row is BOTH an inbound route and
//     a campaign's caller id (lib/phone/oldest-number.ts), and nothing tells
//     an outbound-only caller id apart, so every number path refuses a leads
//     account: the admin number (409 wrong_site, as vox), the ops restore
//     route (same rule), the onboarding (its short path buys nothing) and
//     the connector claim (numberRouteRefused, 409 wrong_site). An
//     outbound-only caller-id concept is a leads-LAUNCH prerequisite;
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

/** POST /api/admin/numbers refuses this account (409 wrong_site): every non-reception site, leads included (SITE10). */
export function adminNumberAssignRefused(rawSite: string | null | undefined): boolean {
  return !siteAllows(rawSite, "reception");
}

/**
 * SITE10: no path may give this account a phone_numbers row (an inbound
 * route): a leads account, ever. Asked by the paths that are not reception's
 * own (the connector claim, lib/connectors/numbers.ts claimNumber).
 */
export function numberRouteRefused(rawSite: string | null | undefined): boolean {
  return rawSite === "leads";
}

/** POST /api/admin/demo-user refuses this account as the home-page demo (409 wrong_site). */
export function adminDemoAccountRefused(rawSite: string | null | undefined): boolean {
  return !siteAllows(rawSite, "reception");
}
