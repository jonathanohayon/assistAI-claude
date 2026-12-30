// What the customer agreed to on « Payer », and whether the order the server is about to create is still that.
// PURE and client-safe (no lib/db): the vox page sends it, lib/order-create.ts compares it BEFORE anything is created.
// The page's figures are only ever COMPARED: what is charged is always the server's own amount.

/** An amount in whole cents: the integer the payment provider's two decimals are written from (lib/hyp.ts toFixed(2)). */
export const amountCents = (n: number): number => Math.round(n * 100);

export type OrderExpected = {
  amount: number;
  currency: "EUR" | "ILS";
  /** The minutes included per month in the plan, as shown. */
  minutes: number;
};

/** « amount »: the total or its currency differs; « terms »: same total, but not the same plan. */
export type OrderDifference = "amount" | "terms";

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

/** Strict read of the body's `expected`: null for anything missing or malformed. */
export function parseOrderExpected(x: unknown): OrderExpected | null {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
  const v = x as Record<string, unknown>;
  if (!isNum(v.amount) || !isNum(v.minutes) || (v.currency !== "EUR" && v.currency !== "ILS")) return null;
  return { amount: v.amount, currency: v.currency, minutes: v.minutes };
}

/** What changed between what was shown and what would be ordered now; null = nothing. */
export function orderDifference(shown: OrderExpected, now: { amount: number; currency: string; minutes: number | null }): OrderDifference | null {
  if (amountCents(shown.amount) !== amountCents(now.amount) || shown.currency !== now.currency) return "amount";
  return shown.minutes === now.minutes ? null : "terms";
}
