// HYP callback, multi-line order (P4): payment_orders.products is NOT NULL.
// SERVER-ONLY (lib/db). Called by app/api/dashboard/hyp/callback/route.ts
// AFTER the same VERIFY, the same Order check and the same validateHypReturn
// (amount + coin against expected_amount = the SUM of the lines). A legacy
// order (products NULL) never reaches this file.
//
// What a paid multi-line order does, in ONE transaction:
//   - the order row is locked (FOR UPDATE); already paid → nothing (idempotent,
//     as the legacy path);
//   - the USER row is locked too (FOR UPDATE), so two orders of the same
//     account activate one after the other; then, if one of this order's
//     overage lines is already on another PAID order, the payment is refused
//     (status failed + an admin alert for the refund): the same overage is
//     never recorded as billed twice;
//   - users: the legacy fields exactly as the legacy path (status active,
//     plan = the order's plan_key, period, paidUntil, trial cleared, card
//     fields) plus products = { base, addons } from the lines;
//   - the order: paid, paidAt, hyp_transaction_id, raw response, and the base
//     line gains the period it paid for (periodStart / periodEnd). Overage
//     lines are recorded as billed by the order being PAID.
// Then the logs and the confirmation email listing the lines (best-effort).

import { and, eq, isNotNull, ne } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { nextPaidUntil } from "@/lib/billing-activation";
import type { Period } from "@/lib/billing-pricing";
import { db } from "@/lib/db";
import { paymentOrders, users } from "@/lib/db/schema";
import { sendOrderConfirmationEmail } from "@/lib/email";
import { auditCode } from "@/lib/events/audit-events";
import { extractCardFromVerify } from "@/lib/hyp";
import { logEvent } from "@/lib/logger";
import { accountSite } from "@/lib/site-url";
import { billedOverageKeys, overageKey, parseOrderLines, selectionOf, type OrderLine } from "@/lib/order-lines";
import { PAYMENT_UNDER_REVIEW, retryPassingFault, transactionAlreadyUsed } from "@/lib/payment-save";
import { alertRefusedPayment, alertSecondPayment, answerToKeep, closeWithoutAccount, lockAccountThenOrder, markOrderFailed } from "@/lib/payment-return";

export type ActivationOrder = {
  id: string;
  userId: string;
  planKey: string;
  period: string;
  currency: string;
  expectedAmount: number;
  products: unknown;
};

/** The start of the period a payment buys: the same base as nextPaidUntil. */
export function coverageStart(currentPaidUntil: Date | null | undefined, now: Date): Date {
  return currentPaidUntil && currentPaidUntil.getTime() > now.getTime() ? currentPaidUntil : now;
}

type TxResult = { kind: "no_account" } | { kind: "paid" } | { kind: "already" } | { kind: "overage_already_billed"; keys: string[] };

/** Returns the billing query suffix ("?paid=1" | PAYMENT_UNDER_REVIEW), or null: the order has no account. */
export async function activateProductsOrder(opts: {
  order: ActivationOrder;
  period: Period;
  verifyRaw: Record<string, string>;
  now: Date;
  locale: string;
}): Promise<string | null> {
  const { order, period, now } = opts;
  const raw = opts.verifyRaw;
  const lines = parseOrderLines(order.products);
  if (!lines) {
    await markOrderFailed(order.id, raw);
    await logEvent({
      source: "auth",
      event: "subscription_payment_rejected",
      message: "subscription_payment_rejected",
      level: "warn",
      userId: order.userId,
      metadata: { orderId: order.id, reason: "invalid_lines" },
    });
    await alertAdmins({
      key: `payment_needs_review:${order.id}`,
      subject: "A paid HYP order could not be activated",
      body: `Order ${order.id}: its lines are unreadable. HYP verified the payment; check it and refund or activate by hand.`,
      dedupMs: 24 * 60 * 60 * 1000,
    });
    return PAYMENT_UNDER_REVIEW;
  }
  const txnId = raw.Id ?? null;

  let result: TxResult;
  try {
    result = await retryPassingFault(() => db.transaction(async (tx): Promise<TxResult> => {
      const locked = await lockAccountThenOrder(tx, order.userId, order.id);
      if (!locked) return { kind: "no_account" };
      if (locked.status === "paid") return { kind: "already" };

      // Never record the same (entry, periodStart) as billed twice.
      const others = await tx
        .select({ products: paymentOrders.products })
        .from(paymentOrders)
        .where(
          and(
            eq(paymentOrders.userId, order.userId),
            eq(paymentOrders.status, "paid"),
            isNotNull(paymentOrders.products),
            ne(paymentOrders.id, order.id),
          ),
        );
      const billed = billedOverageKeys(
        others.flatMap((r) => {
          const l = parseOrderLines(r.products);
          return l ? [l] : [];
        }),
      );
      const dup = lines.flatMap((l) => (l.kind === "overage" && billed.has(overageKey(l.entry, l.periodStart)) ? [overageKey(l.entry, l.periodStart)] : []));
      if (dup.length > 0) return { kind: "overage_already_billed", keys: dup };

      const start = coverageStart(locked.paidUntil, now);
      const newPaidUntil = nextPaidUntil(locked.paidUntil, now, period);
      const card = extractCardFromVerify(raw);
      const paidLines: OrderLine[] = lines.map((l, i) =>
        i === 0 && l.kind === "base" ? { ...l, periodStart: start.toISOString(), periodEnd: newPaidUntil.toISOString() } : l,
      );

      await tx
        .update(users)
        .set({
          subscriptionStatus: "active",
          subscriptionPlan: order.planKey,
          subscriptionPeriod: period,
          paidUntil: newPaidUntil,
          autoRenew: true,
          cancelledAt: null,
          trialEndsAt: null,
          trialWarningSentAt: null,
          deletionLockedUntil: null,
          products: selectionOf(lines),
          ...(card.token ? { hypToken: card.token } : {}),
          ...(card.tokenExp ? { hypTokenExp: card.tokenExp } : {}),
          ...(card.last4 ? { cardLast4: card.last4 } : {}),
          ...(card.brand ? { cardBrand: card.brand } : {}),
        })
        .where(eq(users.id, order.userId));

      await tx
        .update(paymentOrders)
        .set({ status: "paid", paidAt: now, hypTransactionId: txnId, rawResponse: answerToKeep(raw), products: paidLines })
        .where(eq(paymentOrders.id, order.id));
      return { kind: "paid" };
    }));
  } catch (err) {
    if (transactionAlreadyUsed(err)) {
      await logEvent({
        source: "auth",
        event: "subscription_payment_duplicate",
        message: "subscription_payment_duplicate",
        level: "warn",
        userId: order.userId,
        metadata: { orderId: order.id, txnId: auditCode(txnId) },
      });
      await alertRefusedPayment(order, raw, "transaction_already_used");
      return PAYMENT_UNDER_REVIEW;
    }
    throw err;
  }

  if (result.kind === "no_account") {
    await closeWithoutAccount(order, raw);
    return null;
  }
  if (result.kind === "already") {
    await alertSecondPayment(order, raw);
    return "?paid=1";
  }
  if (result.kind === "overage_already_billed") {
    await markOrderFailed(order.id, raw);
    await logEvent({
      source: "auth",
      event: "subscription_payment_rejected",
      message: "subscription_payment_rejected",
      level: "warn",
      userId: order.userId,
      // Audit row (lib/events/audit-events.ts): the overage keys are in the admin alert below.
      metadata: { orderId: order.id, reason: "overage_already_billed" },
    });
    await alertAdmins({
      key: `payment_needs_review:${order.id}`,
      subject: "A paid HYP order repeated an overage already billed",
      body: `Order ${order.id} was paid on HYP but carries an overage already billed by another paid order (${result.keys.join(", ")}). It was NOT activated: refund it on the masof.`,
      dedupMs: 24 * 60 * 60 * 1000,
    });
    return PAYMENT_UNDER_REVIEW;
  }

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
      lines: lines.map((l) => l.kind),
    },
  });

  try {
    const [u] = await db.select({ email: users.email, site: users.site }).from(users).where(eq(users.id, order.userId)).limit(1);
    if (u?.email) {
      const mail = await sendOrderConfirmationEmail(u.email, {
        site: accountSite(u.site),
        lines,
        period,
        amount: order.expectedAmount,
        currency: order.currency,
        locale: opts.locale,
      });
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
    }
  } catch (e) {
    await logEvent({
      source: "auth",
      event: "subscription_email_failed",
      message: `Exception envoi email de confirmation (order ${order.id})`,
      level: "warn",
      userId: order.userId,
      metadata: { error: e instanceof Error ? e.message : String(e) },
    });
  }
  return "?paid=1";
}
