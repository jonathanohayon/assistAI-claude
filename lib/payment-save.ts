// How a payment's result is recorded. SERVER-ONLY. Used by
// app/api/dashboard/hyp/callback/route.ts and lib/order-activation.ts:
// database work is tried again on passing codes, the billing page gets one of
// the two states below, and one alert is sent; logs carry codes only.

import { alertAdmins } from "@/lib/alerts";
import { databaseFault } from "@/lib/db/fault";

/** The billing page's query for a payment we are checking (followed by &order=<id>). */
export const PAYMENT_BEING_CHECKED = "?payment=checking";
/** The billing page's query for a payment to look into. */
export const PAYMENT_UNDER_REVIEW = "?payment=review";

const TRANSACTION_ONCE = "payment_orders_hyp_transaction_id_unique";

/** The provider's transaction is already on another order. */
export function transactionAlreadyUsed(e: unknown): boolean {
  const { code, constraint } = databaseFault(e);
  return code === "23505" && constraint === TRANSACTION_ONCE;
}

/** The codes worth another try. */
const passes = (code: string): boolean =>
  /^(08...|57P0[123]|53300|40001|40P01|55P03)$/.test(code) || /^(CONNECTION_\w+|CONNECT_TIMEOUT|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE)$/.test(code);

/** The waits before the 2nd, 3rd and 4th try, in ms. */
export const SAVE_RETRY_WAITS_MS: readonly number[] = [100, 400, 1200];

/** Runs database work again on a passing code. `run` reads the order's state first and holds database work only. */
export async function retryPassingFault<T>(run: () => Promise<T>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await run();
    } catch (e) {
      if (tries >= SAVE_RETRY_WAITS_MS.length || !passes(databaseFault(e).code)) throw e;
      await wait(SAVE_RETRY_WAITS_MS[tries]!);
    }
  }
}

/** One alert: the order, an amount and a code. Never throws. */
export async function reportPaymentNotSaved(orderId: string, confirmedAmount: string | undefined, code: string): Promise<void> {
  const amount = /^\d{1,9}(?:\.\d{1,2})?$/.test(confirmedAmount ?? "") ? confirmedAmount : "not given";
  console.error(`[payment] order ${orderId} confirmed but not saved (${code})`);
  await alertAdmins({
    key: `payment_not_saved:${orderId}`,
    subject: "A confirmed payment could not be recorded",
    body: `Order ${orderId} (${code}). Confirmed amount: ${amount}. The customer reads that the payment is being checked. Check it at HYP, then activate the order by hand or refund it.`,
    dedupMs: 24 * 60 * 60 * 1000,
    withoutDatabase: true,
  });
}

/** One alert: the order, to look up at the provider, and why (a closed code). Never throws. */
export async function reportPaymentNotConfirmed(orderId: string, reason: "no_answer" | "not_authentic"): Promise<void> {
  console.error(`[payment] order ${orderId}: not confirmed (${reason})`);
  const said = reason === "no_answer" ? "HYP did not answer when asked to confirm" : "HYP did not recognise this return when asked to confirm";
  await alertAdmins({
    key: `payment_not_confirmed:${orderId}`,
    subject: "A payment is NOT confirmed: look it up at HYP",
    body: `Order ${orderId} (${reason}). The customer came back from the payment page as paid, but ${said}. The payment is NOT confirmed and nothing was activated. Look the order up at HYP: if it was paid, activate it by hand or refund it.`,
    dedupMs: 24 * 60 * 60 * 1000,
    withoutDatabase: true,
  });
}
