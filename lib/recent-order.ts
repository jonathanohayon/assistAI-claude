// What the billing pages ask about the account's orders. SERVER-ONLY.

import { and, desc, eq, gt, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { paymentOrders } from "@/lib/db/schema";
import { isUuid } from "@/lib/uuid";

const RECENT_MS = 60 * 60 * 1000;

/**
 * An order opened less than an hour ago with no result, and none paid since:
 * a page may ask about it, never state nor block.
 */
export async function hasRecentOrder(userId: string, now: Date = new Date()): Promise<boolean> {
  const [last] = await db
    .select({ status: paymentOrders.status })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), or(eq(paymentOrders.status, "paid"), and(eq(paymentOrders.status, "pending"), gt(paymentOrders.createdAt, new Date(now.getTime() - RECENT_MS))))))
    .orderBy(desc(sql`coalesce(${paymentOrders.paidAt}, ${paymentOrders.createdAt})`))
    .limit(1);
  return last?.status === "pending";
}

/** Whether this order of this account is paid now (the `order` of ?payment=checking): the check is over. */
export async function orderIsPaid(userId: string, orderId: string): Promise<boolean> {
  if (!isUuid(orderId)) return false;
  const [o] = await db
    .select({ status: paymentOrders.status })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.id, orderId), eq(paymentOrders.userId, userId)))
    .limit(1);
  return o?.status === "paid";
}
