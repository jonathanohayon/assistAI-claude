// Why a payment could not start, as the pages say it: too many attempts has its own
// sentences (« in an hour », or « tomorrow » when the answer names the day's limit),
// everything else keeps the usual one. Both sites read the refusal here.
export type PaymentRefusal = "too_many" | "too_many_today" | "failed";
/** Reception's line also says that the amount is no longer the one shown. */
export type PaymentStartError = PaymentRefusal | "amount_changed";

/** What the page shows for a plan and a period: sent with the click, compared by the route. */
export type ShownAmount = { amount: number; currency: "EUR" | "ILS" };

/** The route's amount, when it is not the one the page showed (409); null for any other answer. */
export function changedAmount(status: number, body: unknown): ShownAmount | null {
  if (status !== 409 || typeof body !== "object" || body === null) return null;
  const { error, amount, currency } = body as Record<string, unknown>;
  if (error !== "amount_changed" || typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
  return currency === "EUR" || currency === "ILS" ? { amount, currency } : null;
}

export function paymentStartError(status: number, body: unknown): PaymentRefusal {
  const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (status !== 429 || b.error !== "too_many_payment_attempts") return "failed";
  return b.limit === "day" ? "too_many_today" : "too_many";
}
