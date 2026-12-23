// One payment at a time per account. SERVER-ONLY (lib/db). Used by
// lib/order-create.ts.
//
// Once a payment page has been given out it can still be paid, whatever the
// customer closes or cancels: no other one opens before its order's deadline
// (paymentOrders.expiresAt, after which a payment activates nothing and an
// admin is told: lib/payment-return.ts). An order whose page never existed is
// closed at once.

import { and, desc, eq, gt } from "drizzle-orm";

import { db } from "@/lib/db";
import { paymentOrders, users } from "@/lib/db/schema";

export const ORDER_WINDOW_MS = 30 * 60 * 1000;

/** The refusal: `until` = when another payment can be opened (ISO). */
export type OrderPending = { error: "order_pending"; until: string };

type Exec = Pick<typeof db, "select">;

/** The account's waiting order, or null. */
export async function orderPending(userId: string, now: Date, exec: Exec = db): Promise<OrderPending | null> {
  const [o] = await exec
    .select({ until: paymentOrders.expiresAt })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "pending"), gt(paymentOrders.expiresAt, now)))
    .orderBy(desc(paymentOrders.expiresAt))
    .limit(1);
  return o ? { error: "order_pending", until: o.until.toISOString() } : null;
}

type NewOrder = Omit<typeof paymentOrders.$inferInsert, "userId" | "status" | "expiresAt">;

/** Check and insert under a lock on the user row: of two requests at once, one order. */
export async function openOrder(userId: string, order: NewOrder, now: Date): Promise<{ id: string } | OrderPending> {
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const waiting = await orderPending(userId, now, tx);
    if (waiting) return waiting;
    const [row] = await tx
      .insert(paymentOrders)
      .values({ ...order, userId, status: "pending", expiresAt: new Date(now.getTime() + ORDER_WINDOW_MS) })
      .returning({ id: paymentOrders.id });
    return row;
  });
}

/** The provider gave no payment page: nobody can pay this order. */
export async function closeUnopenedOrder(orderId: string): Promise<void> {
  await db
    .update(paymentOrders)
    .set({ status: "failed" })
    .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.status, "pending")));
}
