// Shared state of the plan-checkout route doubles (scripts/tests/plan-checkout-route.test.ts).
// Every double records what the route asked of it; nothing leaves the process.
export type Call = { what: string; args: unknown[] };
export type PlanCheckoutState = {
  session: { user: { id: string } } | null;
  /** users rows by id, as the route's selects read them. */
  users: Record<string, Record<string, unknown>>;
  calls: Call[];
};
const g = globalThis as { __planCheckoutState?: PlanCheckoutState };
export function state(): PlanCheckoutState {
  if (!g.__planCheckoutState) g.__planCheckoutState = { session: null, users: {}, calls: [] };
  return g.__planCheckoutState;
}
export function record(what: string, ...args: unknown[]) {
  state().calls.push({ what, args });
}
