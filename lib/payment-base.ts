// The public base of the HYP payment return URLs (success / cancel both land
// on /api/dashboard/hyp/callback, the ONLY place an order gets confirmed).
//
// It used to be `process.env.APP_URL + "/api/…"` unguarded: with APP_URL
// unset, HYP was handed "undefined/api/dashboard/hyp/callback…", so a real
// payment would be charged and never activated. Now an unusable base makes
// the payment REFUSED before anything is written or sent to HYP.
//
// SITE4: the base is the PAYER's site (users.site, lib/site-url.ts
// siteAppUrl): its canonical origin when SITE_HOSTS is active, else today's
// APP_URL rule, byte-identical (and the same refusal when it is unusable), so
// a vox payer lands back on vox.

import { siteAppUrl } from "./site-url";
import type { Site } from "./sites";

export const PAYMENT_BASE_UNAVAILABLE = "payment_base_unavailable";

/**
 * The base URL (no trailing slash) the HYP return URLs are built on, or null
 * when none is usable. Accepted: an absolute https URL, or http on localhost
 * (dev). Anything else (unset, empty, "undefined", a relative path, another
 * scheme, a path / query / fragment) → null.
 */
export function paymentReturnBase(site: Site, env: Record<string, string | undefined> = process.env): string | null {
  const raw = (siteAppUrl(site, env) ?? "").trim().replace(/\/+$/, "");
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const h = u.hostname;
  const local = h === "localhost" || h === "127.0.0.1" || /\.(test|example|localhost)$/.test(h);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== "/")) return null;
  return `${u.protocol}//${u.host}`;
}

/** The HYP success / cancel URLs on a usable base (the exact strings as before). */
export function hypReturnUrls(base: string, locale: string): { successUrl: string; cancelUrl: string } {
  const successUrl = base + "/api/dashboard/hyp/callback?locale=" + locale;
  return { successUrl, cancelUrl: successUrl + "&cancelled=1" };
}

/** The admin alert raised when a payment is refused for want of a base. */
export const PAYMENT_BASE_ALERT = {
  key: "payment_base_unavailable",
  subject: "Payment refused: no public base URL",
  body: "A customer tried to pay, but APP_URL is not a usable https URL, so the HYP return URLs could not be built. The payment was refused before anything reached HYP. Set APP_URL (e.g. https://aitamara.com).",
  dedupMs: 24 * 60 * 60 * 1000,
} as const;
