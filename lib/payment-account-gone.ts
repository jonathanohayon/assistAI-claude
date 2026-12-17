// A payment completed at HYP for an order whose account no longer exists (tamaraVlad's PR 2): the
// callback sends the payer, signed out, to their site's sign-in page with ?payment=account_gone
// (VP 18/12). Both sign-in pages show the catalogue sentence ONLY for that exact token; no text of
// the URL is ever shown.
import { SIGNED_OUT_PAYMENT } from "./site-paths";

// The tokens live in ONE place (tamaraVlad's lib/site-paths.ts SIGNED_OUT_PAYMENT, which the callback's
// redirect uses); these names are kept for the pages and their tests.
export const ACCOUNT_GONE_PAYMENT = SIGNED_OUT_PAYMENT.accountGone;
/** An orphan order whose HYP code is not a success (or an unknown order id): the plain failed line (VP 18/12). */
export const PAYMENT_FAILED = SIGNED_OUT_PAYMENT.failed;

/** True only for the exact token; any other ?payment= value (or an array, or nothing) → false. */
export function showsAccountGone(payment: unknown): boolean {
  return payment === ACCOUNT_GONE_PAYMENT;
}

/** True only for the exact « failed » token. */
export function showsPaymentFailed(payment: unknown): boolean {
  return payment === PAYMENT_FAILED;
}
