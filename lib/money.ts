// How an amount is written, on every screen and in every e-mail: the reader's language decides ("1 690 €", "€1,690",
// "‏1,690 ‏₪" with its direction marks). Writing only: the amounts charged and stored never go through here.
// No import, so client bundles and e-mails share it.
const NUMBER_LOCALE: Record<string, string> = { fr: "fr-FR", he: "he-IL", en: "en-US" };

/**
 * Whole amounts without decimals, others with their two. `perMinute`: always two (0,39 €, 1,50 ₪).
 * An unknown language is written as French; an invalid currency code throws, as Intl does.
 */
export function formatMoney(amount: number, currency: string, locale: string, perMinute = false): string {
  const digits = perMinute || Math.round(amount * 100) % 100 !== 0 ? 2 : 0;
  return new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? "fr-FR", {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(amount);
}

/** The currency's sign alone, to name it: "€", "₪". */
export function currencySign(currency: string): string {
  return new Intl.NumberFormat("fr-FR", { style: "currency", currency }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
}
