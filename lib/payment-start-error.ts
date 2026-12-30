// Why a payment could not start, as the pages say it: too many attempts has its own
// sentences (« in an hour », or « tomorrow » when the answer names the day's limit),
// everything else keeps the usual one. Both sites read the refusal here.
export type PaymentStartError = "too_many" | "too_many_today" | "failed";

export function paymentStartError(status: number, body: unknown): PaymentStartError {
  const b = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (status !== 429 || b.error !== "too_many_payment_attempts") return "failed";
  return b.limit === "day" ? "too_many_today" : "too_many";
}
