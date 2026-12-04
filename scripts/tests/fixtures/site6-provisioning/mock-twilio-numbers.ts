// Test double for @/lib/twilio-numbers: every call is recorded in
// globalThis.__site6Twilio; nothing is sent. The search finds no number, so a
// reception account that passes the site gate stops at 404 before any purchase.
const g = globalThis as { __site6Twilio?: string[] };
const record = (name: string) => (g.__site6Twilio ??= []).push(name);

export interface AvailableNumber {
  phoneNumber: string;
}
export interface PurchasedNumber {
  phoneNumber: string;
  sid: string;
}
export async function searchAvailableNumbers(): Promise<AvailableNumber[]> {
  record("searchAvailableNumbers");
  return [];
}
export async function purchaseNumber(): Promise<PurchasedNumber> {
  record("purchaseNumber");
  throw new Error("purchaseNumber is not available in tests");
}
export async function releaseNumber(): Promise<void> {
  record("releaseNumber");
}
export async function listIncomingNumbers(): Promise<PurchasedNumber[]> {
  record("listIncomingNumbers");
  return [];
}
