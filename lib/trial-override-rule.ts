// THE ADMIN'S FRESH TRIAL: which account it accepts, PURE (no DB), the one
// rule shared by the route (lib/trial-override.ts grantFreshTrial, under the
// account lock) and the admin number-standing block (which shows the button
// only where the route would accept): a non-admin account whose status is a
// trial one (trialing / trial_paused) on a known site.
import { isSite, type Site } from "./sites";
import { TRIAL_PAUSED_STATUS } from "./trial";

export const FRESH_TRIAL_STATUSES: readonly string[] = ["trialing", TRIAL_PAUSED_STATUS];

/**
 * The account's site when POST /api/admin/users/[userId]/fresh-trial accepts
 * it (the trial restarts with THAT site's length); null = 409
 * not_a_trial_account.
 */
export function freshTrialSite(u: { role: string | null; subscriptionStatus: string; site: unknown }): Site | null {
  if (u.role === "admin" || !FRESH_TRIAL_STATUSES.includes(u.subscriptionStatus) || !isSite(u.site)) return null;
  return u.site;
}
