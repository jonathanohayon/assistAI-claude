// The last day of an account's paid subscription, written out for the deletion's
// confirmation (delete-account-section.tsx), or null (lib/paid-time-left.ts).
// Every reception page with that block takes it from here. Pure.
import { displayTimeZone } from "@/lib/display-timezone";
import { paidTimeLeft } from "@/lib/paid-time-left";

export function paidUntilDay(
  account: { subscriptionStatus: string | null; paidUntil: Date | null; timeZone: string | null } | undefined,
  locale: string,
  now: Date,
): string | null {
  const until = account ? paidTimeLeft(account, now) : null;
  if (!account || !until) return null;
  return until.toLocaleDateString(locale === "he" ? "he-IL" : locale === "en" ? "en-US" : "fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: displayTimeZone({ timeZone: account.timeZone, site: "reception" }),
  });
}
