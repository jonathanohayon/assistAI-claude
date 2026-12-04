// The wizard's claim refusals whose way out is the account's offer
// (« Voir votre offre » → billing): the number entitlement (#554,
// lib/connectors/number-entitlement.ts), and account_inactive (no active
// plan, returning e-mails included). Import-free: the wizard and its
// tests share it.
export const CLAIM_SEE_PLAN = ["number_entitlement_plan_full", "number_entitlement_trial_used", "number_entitlement_none", "account_inactive"] as const;

export function claimSeesPlan(code: string | null): boolean {
  return code !== null && (CLAIM_SEE_PLAN as readonly string[]).includes(code);
}
