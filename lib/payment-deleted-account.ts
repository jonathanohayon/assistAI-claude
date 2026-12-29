// A HYP payment return for an order that EXISTS in payment_orders with
// user_id NULL: its account was deleted (migration 0079 keeps the order as a
// payment record). The callback (app/api/dashboard/hyp/callback/route.ts)
// verifies nothing, changes nothing and activates nothing (no account), and
// calls this: ONE admin-only event per return and ONE admin alert per order
// (alertAdmins' ledger dedups on `payment_for_deleted_account:<orderId>` for
// 30 days; the event is written on every return). An unknown order id (a
// crafted URL) never reaches here.
// Everything HYP's redirect says is a CLAIM: no VERIFY call is made for an
// orphan order, so the result code, transaction id and amount are labelled
// « annoncé » and the text never states that a payment happened. Ids and
// amounts only: never the provider's payload, a name or card data.
// Never throws: the callback's answer does not depend on it.

import { alertAdmins } from "@/lib/alerts";
import { logEvent } from "@/lib/logger";

export const PAYMENT_FOR_DELETED_ACCOUNT_EVENT = "payment_for_deleted_account";

/** One alert per order for this long (the ledger's dedup window). */
export const PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS = 30 * 24 * 60 * 60 * 1000;

/** HYP's success result code (CCode). A CLAIM in the redirect until verified. */
export const HYP_CCODE_SUCCESS = "0";

/** Test seams: the event writer and the alert sender. */
export const paymentDeletedAccountDeps: {
  log: typeof logEvent;
  alert: typeof alertAdmins;
} = {
  log: (e) => logEvent(e),
  alert: (a) => alertAdmins(a),
};

type Order = { id: string; expectedAmount: number; currency: string };

export type PaymentForDeletedAccountMeta = {
  orderId: string;
  txnId?: string;
  /** The order's stored amount (what was asked). */
  amount: number;
  currency: string;
  /** The amount HYP's redirect announced (unverified), when it carried one. */
  claimedAmount?: string;
  ccode?: string;
};

const param = (params: Record<string, string>, k: string, max: number): string | undefined => {
  const v = params[k];
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
};

/** The event's metadata: these keys only, nothing from the payload but the announced txn id, amount and code. */
export function paymentForDeletedAccountMeta(order: Order, params: Record<string, string>): PaymentForDeletedAccountMeta {
  const txnId = param(params, "Id", 64);
  const claimedAmount = param(params, "Amount", 32);
  const ccode = param(params, "CCode", 16);
  return {
    orderId: order.id,
    ...(txnId ? { txnId } : {}),
    amount: order.expectedAmount,
    currency: order.currency,
    ...(claimedAmount ? { claimedAmount } : {}),
    ...(ccode ? { ccode } : {}),
  };
}

export const PAYMENT_FOR_DELETED_ACCOUNT_SUBJECT =
  "Retour de paiement pour une commande dont le compte n'existe plus (non vérifié : à contrôler chez HYP)";

/** The alert: every value from the redirect labelled « annoncé »; nothing states a payment as fact. */
export function paymentForDeletedAccountAlert(meta: PaymentForDeletedAccountMeta): { subject: string; body: string } {
  const amountLine = meta.claimedAmount
    ? `montant annoncé : ${meta.claimedAmount} ${meta.currency}`
    : `montant de la commande : ${meta.amount} ${meta.currency}`;
  return {
    subject: PAYMENT_FOR_DELETED_ACCOUNT_SUBJECT,
    body: [
      `Commande : ${meta.orderId}`,
      `txn id annoncé : ${meta.txnId ?? "aucun"}`,
      amountLine,
      `CCode annoncé : ${meta.ccode ?? "aucun"}`,
      "",
      "Ces valeurs viennent du retour HYP et ne sont pas vérifiées. Le compte a été supprimé : rien n'a été activé. À vérifier chez HYP ; si un débit y est confirmé, un remboursement manuel est à envisager.",
    ].join("\n"),
  };
}

export async function reportPaymentForDeletedAccount(order: Order, params: Record<string, string>): Promise<void> {
  try {
    const meta = paymentForDeletedAccountMeta(order, params);
    try {
      await paymentDeletedAccountDeps.log({
        source: "auth",
        event: PAYMENT_FOR_DELETED_ACCOUNT_EVENT,
        message: `Retour de paiement non vérifié pour une commande dont le compte n'existe plus (commande ${meta.orderId}, CCode annoncé ${meta.ccode ?? "aucun"})`,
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
        ...paymentForDeletedAccountAlert(meta),
        dedupMs: PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS,
      });
    } catch {
      // Never throws.
    }
  } catch {
    // Never throws.
  }
}

/**
 * The same for a payment the provider CONFIRMED: the account went while the
 * return was being handled. Same event and same alert key, so one alert per
 * order whichever comes first. Never throws.
 */
export async function reportConfirmedPaymentWithoutAccount(order: Order, raw: Record<string, string>): Promise<void> {
  const meta = paymentForDeletedAccountMeta(order, raw);
  await paymentDeletedAccountDeps
    .log({
      source: "auth",
      event: PAYMENT_FOR_DELETED_ACCOUNT_EVENT,
      message: `Paiement confirmé pour une commande dont le compte n'existe plus (commande ${order.id})`,
      level: "error",
      userId: null,
      metadata: { ...meta, confirmed: true },
    })
    .catch(() => {});
  await paymentDeletedAccountDeps
    .alert({
      key: `${PAYMENT_FOR_DELETED_ACCOUNT_EVENT}:${order.id}`,
      subject: "Paiement confirmé pour une commande dont le compte n'existe plus : remboursement à prévoir",
      body: `Commande : ${order.id}\nMontant de la commande : ${order.expectedAmount} ${order.currency}\n\nHYP a confirmé ce paiement et le compte a été supprimé : rien n'a été activé. À retrouver chez HYP avec la référence de la commande ; un remboursement est probablement dû.`,
      dedupMs: PAYMENT_FOR_DELETED_ACCOUNT_DEDUP_MS,
    })
    .catch(() => {});
}
