// The wizard's cost-line kinds (VP 14/12), zero-import and client-safe: the
// server decides the kind (./number-cost.ts numberCostKind), the client only
// picks its sentence (account.wizard.number.cost.<kind>).
export const NUMBER_COST_KINDS = ["trial", "plan"] as const;
export type NumberCostKind = (typeof NUMBER_COST_KINDS)[number];

/**
 * The claim gate's refusals the server may decide at page load (VP 14/12:
 * step 3 starts blocked with the claim's own sentence). Each is a claim
 * refusal the wizard already words (account.wizard.number.claim.<code>).
 */
export const NUMBER_GATE_REFUSALS = ["account_inactive", "number_entitlement_plan_full", "number_entitlement_trial_used", "number_entitlement_none"] as const;
export type NumberGateRefusal = (typeof NUMBER_GATE_REFUSALS)[number];

/** What the server tells the wizard about the account's number: the cost line's kind, or the gate's refusal (at most one is set). */
export type NumberStanding = { cost: NumberCostKind | null; refusal: NumberGateRefusal | null };
