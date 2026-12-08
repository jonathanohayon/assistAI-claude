// Test double for @/lib/twilio-numbers: no number available, nothing bought or released.
export * from "../../../../lib/twilio-numbers";
import type { AvailableNumber, PurchasedNumber } from "../../../../lib/twilio-numbers";
import { record } from "./effects";
export async function searchAvailableNumbers(opts: Record<string, unknown>): Promise<AvailableNumber[]> {
  record("searchNumbers", { ...opts });
  return [];
}
export async function purchaseNumber(): Promise<PurchasedNumber> {
  record("purchaseNumber");
  throw new Error("purchaseNumber is not available in tests");
}
export async function releaseNumber(): Promise<void> {
  record("releaseNumber");
}
