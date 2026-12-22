// A payment's amount in its own currency. Its own file: the order dialog (client) needs it without billing.ts's imports.
import type { VoxLocale } from "./locales";

const NUMBER_LOCALE: Record<VoxLocale, string> = { fr: "fr-FR", en: "en-IE" };

/** An payment amount in its own stored currency (an order may be in ILS). */
export function formatPaymentAmount(amount: number, currency: string, locale: VoxLocale): string {
  const whole = Number.isInteger(amount);
  try {
    return new Intl.NumberFormat(NUMBER_LOCALE[locale], {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}
