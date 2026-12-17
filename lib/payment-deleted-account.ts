// A HYP payment return for an order whose account was DELETED (migration
// 0079: payment_orders.user_id NULL, the order kept as a payment record).
// The callback (app/api/dashboard/hyp/callback/route.ts) answers
// ?payment=failed without verifying or changing anything: there is no
// account to activate. If the customer was charged, the money has to go back
// by hand, so this logs ONE admin-only event and sends ONE admin alert
// (deduplicated per order). Ids and amounts only: never the provider's
// payload, a name or card data. The result code and transaction id are the
// ones in HYP's redirect, NOT verified (no VERIFY call for an orphan order).
// Never throws: the callback's answer does not depend on it.

import { alertAdmins } from "@/lib/alerts";
import { logEvent } from "@/lib/logger";

export const PAYMENT_FOR_DELETED_ACCOUNT_EVENT = "payment_for_deleted_account";

/** One alert per order for this long (the ledger's dedup window). */
export const PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS = 30 * 24 * 60 * 60 * 1000;

/** Test seams: the event writer and the alert sender. */
export const paymentDeletedAccountDeps: {
  log: typeof logEvent;
  alert: typeof alertAdmins;
} = {
  log: (e) => logEvent(e),
  alert: (a) => alertAdmins(a),
};

export type PaymentForDeletedAccountMeta = {
  orderId: string;
  txnId?: string;
  amount: number;
  currency: string;
  ccode?: string;
};

/** The event's metadata: exactly these keys, nothing from the payload but the txn id and the code. */
export function paymentForDeletedAccountMeta(
  order: { id: string; expectedAmount: number; currency: string },
  params: Record<string, string>,
): PaymentForDeletedAccountMeta {
  const txnId = typeof params.Id === "string" && params.Id ? params.Id.slice(0, 64) : undefined;
  const ccode = typeof params.CCode === "string" && params.CCode ? params.CCode.slice(0, 16) : undefined;
  return {
    orderId: order.id,
    ...(txnId ? { txnId } : {}),
    amount: order.expectedAmount,
    currency: order.currency,
    ...(ccode ? { ccode } : {}),
  };
}

export async function reportPaymentForDeletedAccount(
  order: { id: string; expectedAmount: number; currency: string },
  params: Record<string, string>,
): Promise<void> {
  const meta = paymentForDeletedAccountMeta(order, params);
  const facts = `Order ${meta.orderId} · ${meta.amount} ${meta.currency} · HYP txn ${meta.txnId ?? "none"} · CCode ${meta.ccode ?? "none"} (from HYP's redirect, not verified)`;
  try {
    await paymentDeletedAccountDeps.log({
      source: "auth",
      event: PAYMENT_FOR_DELETED_ACCOUNT_EVENT,
      message: `Paiement HYP reçu pour un compte supprimé : ${facts}`,
      level: "error",
      userId: null,
      metadata: meta,
    });
  } catch {
    // Never throws (the alert below still goes out).
  }
  try {
    await paymentDeletedAccountDeps.alert({
      key: `${PAYMENT_FOR_DELETED_ACCOUNT_EVENT}:${meta.orderId}`,
      subject: "A HYP payment came back for a deleted account: a manual refund may be needed",
      body: `${facts}. The account was deleted, so nothing was activated. Check the transaction at HYP; if the customer was charged, refund it by hand.`,
      dedupMs: PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS,
    });
  } catch {
    // Never throws.
  }
}
