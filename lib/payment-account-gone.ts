// A payment completed at HYP for an order whose account no longer exists (tamaraVlad's PR 2): the
// callback sends the payer, signed out, to their site's sign-in page with ?payment=account_gone
// (VP 18/12). Both sign-in pages show the catalogue sentence ONLY for that exact token; no text of
// the URL is ever shown. Client-safe: no import.
export const ACCOUNT_GONE_PAYMENT = "account_gone";
/** An orphan order whose HYP code is not a success (or an unknown order id): the plain failed line (VP 18/12). */
export const PAYMENT_FAILED = "failed";

/** True only for the exact token; any other ?payment= value (or an array, or nothing) → false. */
export function showsAccountGone(payment: unknown): boolean {
  return payment === ACCOUNT_GONE_PAYMENT;
}

/** True only for the exact « failed » token. */
export function showsPaymentFailed(payment: unknown): boolean {
  return payment === PAYMENT_FAILED;
}
