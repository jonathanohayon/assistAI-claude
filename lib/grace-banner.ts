// The grace banner (VP 18/12, with tamaraVlad's expiredGraceState): an expired PAID subscription
// whose calls are still answered for 3 days. Pure and client-safe: the pages hand it the instant,
// the account's zone and their own pay switch.
//   - {date} = graceEndsAt (an instant, ISO UTC) in the ACCOUNT's time zone, never the server's;
//     day + month + time (3 days is short; the time matters);
//   - the action is TRUE for this account: the billing page when it can pay online (each site's own
//     existing switch: reception planCheckoutAllowed, as TrialExpiredGate; vox ordersOn), else the
//     site's support contact.

export type GraceLocale = "fr" | "en" | "he";

const TAG: Record<GraceLocale, string> = { fr: "fr-FR", en: "en-US", he: "he-IL" };

/** graceEndsAt as the banner shows it, in `timeZone` (an IANA name the account carries). */
export function graceEndsLabel(graceEndsAt: string | Date, locale: GraceLocale, timeZone: string): string {
  const at = typeof graceEndsAt === "string" ? new Date(graceEndsAt) : graceEndsAt;
  return new Intl.DateTimeFormat(TAG[locale], { timeZone, day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(at);
}

export type GraceAction = { kind: "renew"; href: string } | { kind: "contact"; href: string } | null;

/** The banner's action: renew online when the account may pay, else the support contact, else none. */
export function graceAction(canPayOnline: boolean, billingHref: string, supportUrl: string | null): GraceAction {
  if (canPayOnline) return { kind: "renew", href: billingHref };
  return supportUrl ? { kind: "contact", href: supportUrl } : null;
}

/** The same decision for a browser test refused for the account's state (the voice module's testAccountAction). */
export function testAccountAction(canPayOnline: boolean, billingHref: string, supportUrl: string | null): { kind: "billing" | "contact"; href: string } | null {
  const a = graceAction(canPayOnline, billingHref, supportUrl);
  return a && { kind: a.kind === "renew" ? "billing" : "contact", href: a.href };
}
