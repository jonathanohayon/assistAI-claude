// The account's HOME and BILLING paths, per site: the ONE place the server
// writes them for a link it builds for an account (e-mails, the WhatsApp
// digest, the renewal reminder, the HYP payment return). The origin comes
// from lib/site-url.ts (siteBaseUrl / siteAppUrl); this module gives the path.
//
//   reception → today's exact paths, byte-identical: /dashboard,
//               /dashboard/billing, and /<locale>/dashboard/billing where a
//               caller already put the locale in front;
//   vox       → the vox customer space (components/vox/routes.ts VOX_PATHS):
//               /<l>/compte/agents and /<l>/compte/facturation, <l> the
//               account's locale when vox speaks it (fr, en), else fr;
//   leads     → reception's paths for now (leads has no account pages of
//               its own yet; its dashboard is reception's).
//
// A source guard (scripts/tests/site-paths-guard.test.ts) keeps every
// "/dashboard" account link of the e-mail / digest / payment builders here.
import { VOX_PATHS } from "../components/vox/routes";
import { signInPath, voxSignInLocale } from "./auth/sign-in-path";
import type { Site } from "./sites";

const RECEPTION_HOME = "/dashboard";
const RECEPTION_BILLING = "/dashboard/billing";

/** The vox locale of an account: its own when vox speaks it (fr, en), else fr. */
export function voxAccountLocale(locale: string | null | undefined): "fr" | "en" {
  return voxSignInLocale(locale);
}

/** The account's home page path (reception / leads: /dashboard; vox: /<l>/compte/agents). */
export function accountHomePath(site: Site, locale: string | null | undefined): string {
  if (site === "vox") return `/${voxAccountLocale(locale)}${VOX_PATHS.agents}`;
  return RECEPTION_HOME;
}

/** The account's billing page path (reception / leads: /dashboard/billing; vox: /<l>/compte/facturation). */
export function accountBillingPath(site: Site, locale: string | null | undefined): string {
  if (site === "vox") return `/${voxAccountLocale(locale)}${VOX_PATHS.billing}`;
  return RECEPTION_BILLING;
}

/**
 * The billing page path with the locale in front for reception / leads
 * (/<locale>/dashboard/billing: the renewal reminder and the HYP return,
 * byte-identical); vox's own billing path otherwise. `locale` is the caller's
 * already-validated reception locale (fr, he, en).
 */
export function accountBillingPathLocalized(site: Site, locale: string): string {
  if (site === "vox") return accountBillingPath(site, locale);
  return `/${locale}${RECEPTION_BILLING}`;
}

/**
 * The ?payment= tokens of the SIGNED-OUT sign-in page (the one place they
 * are written; the sign-in page reads them):
 *   account_gone → HYP's redirect announced success (CCode 0) for an order
 *                  whose account was deleted: the refund sentence;
 *   failed       → any other / no CCode for such an order: the plain
 *                  payment-failed line.
 */
export const SIGNED_OUT_PAYMENT = { accountGone: "account_gone", failed: "failed" } as const;
export type SignedOutPayment = (typeof SIGNED_OUT_PAYMENT)[keyof typeof SIGNED_OUT_PAYMENT];

/**
 * Where the HYP return sends the payer of an order whose account was DELETED
 * (no session any more: a billing page would bounce to sign-in and lose the
 * message): the SIGNED-OUT sign-in page of the same site and locale, with
 * ?payment=<token>. Reception / leads: /<locale>/login?payment=<token>;
 * vox: /<fr|en>/connexion?payment=<token>. `locale` is the caller's
 * already-validated reception locale (fr, he, en).
 */
export function signedOutPaymentPath(site: Site, locale: string, outcome: SignedOutPayment): string {
  return `${signInPath(site, locale)}?payment=${outcome}`;
}
