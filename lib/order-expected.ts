// What the customer agreed to on « Payer », and whether the order the server is about to create is still that.
// PURE and client-safe (no lib/db): the page sends it, the server (lib/order-create.ts; create-payment's plan body) compares it
// BEFORE anything is created.
// The page's figures are only ever COMPARED: what is charged is always the server's own amount.

import type { ShownAmount } from "@/lib/payment-start-error";

/** An amount in whole cents: the integer the payment provider's two decimals are written from (lib/hyp.ts toFixed(2)). */
export const amountCents = (n: number): number => Math.round(n * 100);

export type OrderExpected = ShownAmount & {
  /** The minutes included per month in the plan, as shown. */
  minutes: number;
};

/** « amount »: the total or its currency differs; « terms »: same total, but not the same plan. */
export type OrderDifference = "amount" | "terms";

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

/** The amount and its currency alone (reception's plan body): null for anything missing or malformed. */
export function parseShownAmount(x: unknown): ShownAmount | null {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
  const { amount, currency } = x as Record<string, unknown>;
  return isNum(amount) && (currency === "EUR" || currency === "ILS") ? { amount, currency } : null;
}

export const sameAmount = (a: { amount: number; currency: string }, b: { amount: number; currency: string }): boolean =>
  amountCents(a.amount) === amountCents(b.amount) && a.currency === b.currency;

/** Strict read of the body's `expected`: null for anything missing or malformed. */
export function parseOrderExpected(x: unknown): OrderExpected | null {
  const shown = parseShownAmount(x);
  const minutes = shown && (x as Record<string, unknown>).minutes;
  return shown && isNum(minutes) ? { ...shown, minutes } : null;
}

/** What changed between what was shown and what would be ordered now; null = nothing. */
export function orderDifference(shown: OrderExpected, now: { amount: number; currency: string; minutes: number | null }): OrderDifference | null {
  if (!sameAmount(shown, now)) return "amount";
  return shown.minutes === now.minutes ? null : "terms";
}
