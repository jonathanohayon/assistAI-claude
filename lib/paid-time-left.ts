// The end of the time an account has PAID for, when it is still ahead: what the
// account deletion says before the customer confirms. Pure: the caller gives the
// row and the clock. null for a trial, an expired account, a date that has
// passed, and a free grant (lib/free-unlimited.ts: its 2099 date is no payment).
import { isFreeUnlimited, type FreeUnlimitedInput } from "./free-unlimited";

const PAID_STATUSES: readonly (string | null)[] = ["active", "cancelled"];

export function paidTimeLeft(account: FreeUnlimitedInput, now: Date): Date | null {
  if (!PAID_STATUSES.includes(account.subscriptionStatus) || isFreeUnlimited(account)) return null;
  return account.paidUntil && account.paidUntil.getTime() > now.getTime() ? account.paidUntil : null;
}
