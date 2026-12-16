// The wizard's refusals whose way out is the account's offer
// (« Voir votre offre » → billing). Import-free: the wizard and its tests
// share it.
//   claim (step 3): the number entitlement (#554,
//     lib/connectors/number-entitlement.ts), account_inactive (no active
//     plan, returning e-mails included) and trial_limit (the trial's one
//     number is used);
//   create (step 1, the form's refusal): trial_limit (the trial's agents are all used).
export const CLAIM_SEE_PLAN = ["number_entitlement_plan_full", "number_entitlement_trial_used", "number_entitlement_none", "account_inactive", "trial_limit"] as const;
export const CREATE_SEE_PLAN = ["trial_limit"] as const;

export function claimSeesPlan(code: string | null): boolean {
  return code !== null && (CLAIM_SEE_PLAN as readonly string[]).includes(code);
}

/** Step 1: the form's refusal (DetailsProblem field "form") whose way out is the offer. */
export function createSeesPlan(problem: { field: string; reason: string } | null): boolean {
  return problem !== null && problem.field === "form" && (CREATE_SEE_PLAN as readonly string[]).includes(problem.reason);
}
