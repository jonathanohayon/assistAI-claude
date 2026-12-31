// What the spending chart draws. Pure, so it is tested without drawing.

export type SpendCurrency = "EUR" | "ILS";
export type SpendGroup = { currency: SpendCurrency; data: { date: string; amount: number }[] };

/**
 * The paid orders, oldest first, one group per currency paid in: amounts in two currencies share no scale.
 * The page's currency comes first, and stands alone when nothing is paid yet.
 */
export function spendByCurrency(payments: readonly { paidAt: string | null; amount: number; currency: string }[], pageCurrency: SpendCurrency): SpendGroup[] {
  const groups = ([pageCurrency, pageCurrency === "EUR" ? "ILS" : "EUR"] as const).map((currency) => ({
    currency,
    data: payments
      .flatMap((p) => (p.paidAt && (p.currency === "ILS" ? "ILS" : "EUR") === currency ? [{ date: p.paidAt, amount: p.amount }] : []))
      .reverse(),
  }));
  const paid = groups.filter((g) => g.data.length > 0);
  return paid.length > 0 ? paid : groups.slice(0, 1);
}

/** An ISO date as a short month in the page's language: "janv. 26", "Jan 26", "ינו׳ 26". */
export function formatMonth(iso: string, locale: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit" }).format(d);
}
