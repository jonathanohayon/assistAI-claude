// Test double for @/lib/hyp: the pure helpers are the real ones; the only
// function that talks to HYP, createPaymentUrl, is replaced by a recorder
// that returns a fake URL (no network, no credentials).
import { record } from "./state";
export { CURRENCY_COIN, currencyForLocale, pageLangFor, HYP_TEMPLATE_ID, extractCardFromVerify } from "../../../../lib/hyp";
export type { Currency, CreatePaymentInput } from "../../../../lib/hyp";
export async function createPaymentUrl(input: unknown): Promise<string> {
  record("hyp.createPaymentUrl", input);
  return "https://hyp.mock.example.test/pay?order=mock";
}
export async function verifyPayment(): Promise<never> {
  throw new Error("verifyPayment is not available in tests");
}
