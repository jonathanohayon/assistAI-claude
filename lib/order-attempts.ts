// How many unpaid orders an account may open. SERVER-ONLY. Used by the two
// places that open one: app/api/dashboard/hyp/create-payment/route.ts and
// lib/order-create.ts. Paid orders are not counted.

import { and, eq, gt, ne, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { paymentOrders, users } from "@/lib/db/schema";

const HOUR_MS = 60 * 60 * 1000;
export const ORDER_ATTEMPTS = { perHour: 10, perDay: 30 } as const;
export const TOO_MANY_PAYMENT_ATTEMPTS = "too_many_payment_attempts";

/** The body of the 429: `limit` is the one that was reached, the day first (it lasts longer). */
export type TooManyAttempts = { error: typeof TOO_MANY_PAYMENT_ATTEMPTS; limit: "hour" | "day" };

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Opens an order with `insert`, or answers that the account has opened too many. One at a time per account. */
export async function openOrder<T>(userId: string, now: Date, insert: (tx: Tx) => Promise<T[]>): Promise<{ order: T } | { refused: TooManyAttempts }> {
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [unpaid] = await tx
      .select({
        day: sql<number>`count(*)::int`,
        hour: sql<number>`(count(*) FILTER (WHERE ${paymentOrders.createdAt} > ${new Date(now.getTime() - HOUR_MS).toISOString()}))::int`,
      })
      .from(paymentOrders)
      .where(and(eq(paymentOrders.userId, userId), ne(paymentOrders.status, "paid"), gt(paymentOrders.createdAt, new Date(now.getTime() - 24 * HOUR_MS))));
    const limit = unpaid!.day >= ORDER_ATTEMPTS.perDay ? "day" : unpaid!.hour >= ORDER_ATTEMPTS.perHour ? "hour" : null;
    if (limit) return { refused: { error: TOO_MANY_PAYMENT_ATTEMPTS, limit } };
    const [order] = await insert(tx);
    return { order: order! };
  });
}
