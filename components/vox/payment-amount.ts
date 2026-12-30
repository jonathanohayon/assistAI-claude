// A payment's amount in its own currency. Its own file: the order dialog (client) needs it without billing.ts's imports.
import { formatMoney } from "@/lib/money";

import type { VoxLocale } from "./locales";

/** A payment amount in its own stored currency (an order may be in ILS). */
export function formatPaymentAmount(amount: number, currency: string, locale: VoxLocale): string {
  try {
    return formatMoney(amount, currency, locale);
  } catch {
    return `${amount} ${currency}`;
  }
}
