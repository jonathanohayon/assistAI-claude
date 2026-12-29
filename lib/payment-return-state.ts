// What a billing page says after the payment page, from its address alone
// (?payment=, ?paid=). Pure and client-safe: reception's billing page and its
// full-screen gate, and the vox billing page, share these two rules.

/** `checking`: we are confirming the payment. `review`: a person looks at it. */
export type PaymentHold = "checking" | "review";

type Value = string | string[] | null | undefined;

/** The exact token only; anything else (an array, another word, nothing) → null. While it is set, the page offers no payment. */
export function paymentHold(payment: Value): PaymentHold | null {
  return payment === "checking" || payment === "review" ? payment : null;
}

/**
 * « Did you just pay? », for an account with a recent order and no result (lib/recent-order.ts). Never beside an answer
 * the address already gives: a hold, a failed or cancelled payment (nothing was paid), a confirmed one.
 */
export function showsRecentOrder(recentOrder: boolean, address: { payment: Value; paid: Value }): boolean {
  return recentOrder && paymentHold(address.payment) === null && address.payment !== "failed" && address.payment !== "cancelled" && address.paid !== "1";
}
