// What a payment return may change on an order, and when an admin is told
// money may be due back. SERVER-ONLY (lib/db). Used by
// app/api/dashboard/hyp/callback/route.ts and lib/order-activation.ts.
//
//   - a return the provider does not confirm changes no order;
//   - a paid order never changes state again;
//   - a confirmed payment that activates nothing raises one admin alert: the
//     order was refused (late, wrong amount or currency, already refused), or
//     it was already paid by ANOTHER transaction.
// The alerts carry the order id and amounts only: never the provider's
// payload, the card or the customer.

import { and, eq, ne, sql, type SQL } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { paymentOrders } from "@/lib/db/schema";

const DEDUP_MS = 24 * 60 * 60 * 1000;

type Order = { id: string; expectedAmount: number; currency: string };
type Raw = Record<string, string>;

/** The amount the provider confirmed, or null when it isn't a plain number. */
const confirmedAmount = (raw: Raw): string | null => (/^\d{1,9}(?:\.\d{1,2})?$/.test(raw.Amount ?? "") ? raw.Amount : null);

const amounts = (order: Order, raw: Raw): string =>
  `Order amount: ${order.expectedAmount.toFixed(2)} ${order.currency}. Confirmed amount: ${confirmedAmount(raw) ?? "not given"}.`;

/** The provider's fields the accounts need: its result code, its reference, the amount and the currency. */
const ACCOUNTING_FIELDS = ["CCode", "Id", "Amount", "Coin"] as const;

/**
 * What an order keeps of the provider's answer, decided by the database as it
 * writes the row: the whole answer, or the accounting fields alone when the
 * order has no account (any more). EVERY write of raw_response goes through
 * here.
 */
export function answerToKeep(raw: Raw): SQL {
  const accounting = Object.fromEntries(ACCOUNTING_FIELDS.flatMap((k) => (/^[\w.-]{1,64}$/.test(raw[k] ?? "") ? [[k, raw[k]]] : [])));
  return sql`CASE WHEN ${paymentOrders.userId} IS NULL THEN ${JSON.stringify(accounting)}::jsonb ELSE ${JSON.stringify(raw)}::jsonb END`;
}

/** Closes an order as failed, unless it is paid. */
export async function markOrderFailed(orderId: string, raw: Raw): Promise<void> {
  await db
    .update(paymentOrders)
    .set({ status: "failed", rawResponse: answerToKeep(raw) })
    .where(and(eq(paymentOrders.id, orderId), ne(paymentOrders.status, "paid")));
}

/** A confirmed payment we refused to activate. `reason` is a closed code. */
export async function alertRefusedPayment(order: Order, raw: Raw, reason: string): Promise<void> {
  await alertAdmins({
    key: `payment_needs_review:${order.id}`,
    subject: "A confirmed payment did not activate its order",
    body: `Order ${order.id} (${reason}). ${amounts(order, raw)} Nothing was activated: check it at HYP, then refund it or activate it by hand.`,
    dedupMs: DEDUP_MS,
  });
}

/**
 * A confirmed return for an order that is already paid. The same transaction
 * coming back (a reloaded page) is nothing; another one is a second payment.
 * Without both transaction numbers they can't be compared: nothing is said.
 */
export async function alertSecondPayment(order: Order, raw: Raw): Promise<void> {
  if (!raw.Id) return;
  const [row] = await db
    .select({ status: paymentOrders.status, txnId: paymentOrders.hypTransactionId })
    .from(paymentOrders)
    .where(eq(paymentOrders.id, order.id))
    .limit(1);
  if (row?.status !== "paid" || !row.txnId || row.txnId === raw.Id) return;
  await alertAdmins({
    key: `payment_second:${order.id}`,
    subject: "An order was paid twice",
    body: `Order ${order.id} was already paid and a second payment was confirmed for it. ${amounts(order, raw)} Only the first one counts: check both at HYP and refund the second.`,
    dedupMs: DEDUP_MS,
  });
}
