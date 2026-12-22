// FREE UNLIMITED ACCESS: an admin's grant (PATCH /api/admin/users/[userId]
// { freeUnlimited: true }). ONE predicate, pure, no clock: the route writes
// FREE_UNLIMITED_PAID_UNTIL, every reader asks isFreeUnlimited.
//
// Stored as an ACTIVE account whose paid period ends in 2099. A normal paid
// account never matches: a paid period is a month or a year from its payment,
// decades before FREE_UNLIMITED_FROM_YEAR. Revoked = "expired" → no longer
// active → no longer matches, at once.

export const FREE_UNLIMITED_PAID_UNTIL = new Date("2099-12-31T00:00:00.000Z");
/** A paid period ending in this UTC year or later is a grant, never a payment. */
export const FREE_UNLIMITED_FROM_YEAR = 2090;

export type FreeUnlimitedInput = { subscriptionStatus: string | null; paidUntil: Date | null };

export function isFreeUnlimited(a: FreeUnlimitedInput): boolean {
  return a.subscriptionStatus === "active" && a.paidUntil !== null && a.paidUntil.getUTCFullYear() >= FREE_UNLIMITED_FROM_YEAR;
}

/**
 * The grant as the connector rules read it: VOX accounts only. Such an account
 * adds agents and takes one number per agent, up to the paid limit, without an
 * order (lib/connectors/entitlement.ts, number-entitlement.ts, number-rule.ts).
 * On another site the grant changes nothing there.
 */
export function voxFreeUnlimited(a: FreeUnlimitedInput & { site: string }): boolean {
  return a.site === "vox" && isFreeUnlimited(a);
}
