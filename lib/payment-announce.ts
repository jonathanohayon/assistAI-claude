// The "paid" event and the customer's confirmation e-mail: once per order.
// SERVER-ONLY. Used by app/api/dashboard/hyp/callback/route.ts and
// lib/order-activation.ts, by the return that records the payment and by any
// later return of the same payment: whichever claims the slot
// (lib/alert-ledger.ts) announces it. Never throws.

import { eq } from "drizzle-orm";

import { claimAlertSlot } from "@/lib/alert-ledger";
import type { Period } from "@/lib/billing-pricing";
import { db } from "@/lib/db";
import { databaseFault } from "@/lib/db/fault";
import { paymentOrders, users } from "@/lib/db/schema";
import { sendOrderConfirmationEmail, sendSubscriptionConfirmationEmail } from "@/lib/email";
import { auditCode } from "@/lib/events/audit-events";
import { logEvent } from "@/lib/logger";
import { parseOrderLines } from "@/lib/order-lines";
import { accountSite } from "@/lib/site-url";

/** A payment is announced within a day of being recorded; its slot is kept longer. */
const ANNOUNCED_WITHIN_MS = 24 * 60 * 60 * 1000;
const SLOT_MS = 30 * 24 * 60 * 60 * 1000;

export type PaidOrder = {
  id: string;
  userId: string;
  planKey: string;
  period: Period;
  currency: string;
  expectedAmount: number;
  /** The order's lines; null = a plan order. */
  products: unknown;
};

/** `txnId`: the transaction this return confirms. Nothing is said for another one. */
export async function announcePayment(order: PaidOrder, txnId: string | null, locale: string): Promise<void> {
  try {
    const [row] = await db
      .select({ status: paymentOrders.status, paidAt: paymentOrders.paidAt, txnId: paymentOrders.hypTransactionId, email: users.email, site: users.site })
      .from(paymentOrders)
      .innerJoin(users, eq(users.id, paymentOrders.userId))
      .where(eq(paymentOrders.id, order.id))
      .limit(1);
    const now = Date.now();
    if (row?.status !== "paid" || row.txnId !== txnId || !row.paidAt || now - row.paidAt.getTime() > ANNOUNCED_WITHIN_MS) return;
    if (!(await claimAlertSlot(`payment_announced:${order.id}`, now, SLOT_MS, SLOT_MS))) return;

    const lines = order.products == null ? null : parseOrderLines(order.products);
    await logEvent({
      source: "auth",
      event: "subscription_paid",
      message: "subscription_paid",
      userId: order.userId,
      // Audit row (lib/events/audit-events.ts): proof only, it survives the account.
      metadata: {
        orderId: order.id,
        plan: order.planKey,
        period: order.period,
        amount: order.expectedAmount,
        currency: order.currency,
        txnId: auditCode(txnId),
        lines: lines?.map((l) => l.kind),
      },
    });

    if (!row.email) return;
    // No personName: users.displayName is the business name, never a
    // greeting (lib/email-greeting.ts). Locale = the payment page's language.
    const common = { period: order.period, amount: order.expectedAmount, currency: order.currency, locale, site: accountSite(row.site) };
    const mail = lines
      ? await sendOrderConfirmationEmail(row.email, { ...common, lines })
      : await sendSubscriptionConfirmationEmail(row.email, { ...common, planKey: order.planKey });
    if (!mail.ok) {
      await logEvent({
        source: "auth",
        event: "subscription_email_failed",
        message: `Échec envoi email de confirmation : ${mail.error?.slice(0, 200) ?? "?"}`,
        level: "warn",
        userId: order.userId,
        metadata: { error: mail.error },
      });
    }
  } catch (e) {
    await logEvent({
      source: "auth",
      event: "subscription_email_failed",
      message: `Exception envoi email de confirmation (order ${order.id})`,
      level: "warn",
      userId: order.userId,
      metadata: { error: databaseFault(e).code },
    });
  }
}
