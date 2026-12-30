// B1: ordering Connect on the vox billing page. Pure and client-safe: the return from the payment page, the order's quote as the
// route sends it, and each refusal's sentence. No amount is computed here:
// every one comes from the order route.
import { paymentHold, type PaymentHold } from "@/lib/payment-return-state";
import { paymentStartError } from "@/lib/payment-start-error";

import type { VoxPayment, VoxPlanState } from "./billing";

/** The page's query, as Next hands it. */
export type VoxBillingQuery = Record<string, string | string[] | undefined>;

export type VoxPaymentReturn =
  /** The server holds a paid order: its own date and amount (never the address's word). */
  | { kind: "received"; payment: VoxPayment; activeUntil: string | null }
  /** The address says « paid », the server has neither a paid order nor one waiting: said as such. */
  | { kind: "none" }
  | { kind: "failed" }
  | { kind: "cancelled" }
  /** A payment is being checked: no order button for this visit. */
  | { kind: PaymentHold };

/**
 * The message after the payment page. `?paid=1` is only a question: the answer
 * is the account's last PAID order (`payments`, newest first) and its plan
 * state, both read on the server. `?payment=checking&order=<id>` says « we are
 * checking » until that order is among the paid ones. A recent order with no
 * result has its own notice: « paid » in the address adds nothing beside it.
 * Any other query → null.
 */
export function voxPaymentReturn(query: VoxBillingQuery, payments: readonly VoxPayment[], plan: VoxPlanState, recentOrder: boolean): VoxPaymentReturn | null {
  const received = (payment: VoxPayment): VoxPaymentReturn => ({ kind: "received", payment, activeUntil: plan.kind === "active" ? plan.until : null });
  const hold = paymentHold(query.payment);
  if (hold) {
    const settled = hold === "checking" ? payments.find((p) => p.id === query.order) : undefined;
    return settled ? received(settled) : { kind: hold };
  }
  if (query.payment === "failed") return { kind: "failed" };
  if (query.payment === "cancelled") return { kind: "cancelled" };
  if (query.paid !== "1" || recentOrder) return null;
  const last = payments[0];
  return last ? received(last) : { kind: "none" };
}

/** What the dialog shows before payment. */
export type VoxOrderQuote = {
  amount: number;
  currency: "EUR" | "ILS";
  plan: { amount: number; minutes: number | null };
  /** Minutes over an earlier period's allowance, not paid yet. */
  overage: { minutes: number; amount: number }[];
  /** The terms differ from the last paid order's. */
  changed: boolean;
};

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** The route's 200 body → the quote; null for anything unexpected (a line this page cannot name is never hidden in a total). */
export function voxOrderQuote(body: unknown): VoxOrderQuote | null {
  if (!isRecord(body) || !isNum(body.amount) || (body.currency !== "EUR" && body.currency !== "ILS") || !Array.isArray(body.lines)) return null;
  let plan: VoxOrderQuote["plan"] | null = null;
  const overage: VoxOrderQuote["overage"] = [];
  for (const l of body.lines) {
    if (!isRecord(l) || !isNum(l.amount)) return null;
    if (l.kind === "base" && !plan) plan = { amount: l.amount, minutes: null };
    else if (l.kind === "overage" && isNum(l.minutes)) overage.push({ minutes: l.minutes, amount: l.amount });
    else return null;
  }
  if (!plan) return null;
  const terms = Array.isArray(body.terms) ? body.terms.find((x) => isRecord(x) && x.kind === "base") : undefined;
  if (isRecord(terms) && isNum(terms.includedMinutes)) plan.minutes = terms.includedMinutes;
  return { amount: body.amount, currency: body.currency, plan, overage, changed: Array.isArray(body.changes) && body.changes.length > 0 };
}

export type VoxOrderError =
  | { kind: "free_unlimited" | "closed" | "pending" | "signed_out" | "too_many" | "too_many_today" | "general" }
  | { kind: "overage_currency"; amount: number; currency: string };

/** The route's refusal « what you agreed to has changed »: its body carries the new quote. */
export const voxOrderChanged = (status: number, body: unknown): boolean => status === 409 && isRecord(body) && body.error === "amount_changed";

/** A refusal → its sentence (account.billing.order.error.<kind>). */
export function voxOrderError(status: number, body: unknown): VoxOrderError {
  if (status === 401) return { kind: "signed_out" };
  const start = paymentStartError(status, body);
  if (start !== "failed") return { kind: start };
  const b = isRecord(body) ? body : {};
  if (b.error === "free_unlimited") return { kind: "free_unlimited" };
  if (b.error === "order_pending") return { kind: "pending" };
  if (b.error === "product_unavailable" || b.error === "product_orders_disabled") return { kind: "closed" };
  if (b.error === "overage_currency_pending" && isNum(b.amount) && typeof b.currency === "string") return { kind: "overage_currency", amount: b.amount, currency: b.currency };
  return { kind: "general" };
}

/** The payment page's address: https only, else null. */
export function voxPaymentUrl(body: unknown): string | null {
  if (!isRecord(body) || typeof body.url !== "string") return null;
  try {
    return new URL(body.url).protocol === "https:" ? body.url : null;
  } catch {
    return null;
  }
}
