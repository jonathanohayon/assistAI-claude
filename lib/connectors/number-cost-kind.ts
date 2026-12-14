// The wizard's cost-line kinds (VP 14/12), zero-import and client-safe: the
// server decides the kind (./number-cost.ts numberCostKind), the client only
// picks its sentence (account.wizard.number.cost.<kind>).
export const NUMBER_COST_KINDS = ["trial", "plan"] as const;
export type NumberCostKind = (typeof NUMBER_COST_KINDS)[number];
