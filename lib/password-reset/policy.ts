// SITE7: the rules of a password reset, pure (no I/O).
//
// The token: 32 random bytes (crypto), base64url (43 characters), sent ONCE,
// in the e-mail link. Only its sha256 (hex) is stored (password_resets
// .token_hash): a database read never hands out a usable link. It is never
// logged, never returned by the API.
//
// The link is on the ACCOUNT's site (lib/site-url.ts siteBaseUrl) and carries
// the token in the URL FRAGMENT (#token=…): a fragment never reaches a server
// (no access log, no Referer, no proxy), the page reads it in the browser and
// POSTs it to /api/auth/password-reset/confirm.

import { createHash, randomBytes } from "node:crypto";

import { siteBaseUrl } from "@/lib/site-url";
import type { Site } from "@/lib/sites";
import { MINUTE_MS } from "@/lib/verification-limits/policy";

export const RESET_TOKEN_BYTES = 32;
/** 30 minutes, applied with the database clock (now() + interval). */
export const RESET_TOKEN_TTL_MINUTES = 30;

// Limits of the request (each in the shared DB limiter, keys are sha256 digests):
//   1 per 60 s per (site, e-mail)   (a double tap sends one e-mail)
//   5 per hour per (site, e-mail)
//   10 per hour per client IP
//   200 per hour in total
export const RESET_REQUEST_COOLDOWN_BUCKET = "pwreset_req_cooldown";
export const RESET_REQUEST_COOLDOWN_MS = MINUTE_MS;
export const RESET_REQUEST_ADDRESS_BUCKET = "pwreset_req_address";
export const RESET_REQUEST_PER_ADDRESS_PER_HOUR = 5;
export const RESET_REQUEST_IP_BUCKET = "pwreset_req_ip";
export const RESET_REQUEST_PER_IP_PER_HOUR = 10;
export const RESET_REQUEST_GLOBAL_BUCKET = "pwreset_req_global";
export const RESET_REQUEST_GLOBAL_PER_HOUR = 200;
// Limits of the confirm: 20 per hour per client IP, 300 per hour in total
// (a 256-bit token cannot be guessed; this bounds the bcrypt work).
export const RESET_CONFIRM_IP_BUCKET = "pwreset_confirm_ip";
export const RESET_CONFIRM_PER_IP_PER_HOUR = 20;
export const RESET_CONFIRM_GLOBAL_BUCKET = "pwreset_confirm_global";
export const RESET_CONFIRM_GLOBAL_PER_HOUR = 300;

/** A new token (base64url, 43 characters). Shown once, in the e-mail. */
export function newResetToken(): string {
  return randomBytes(RESET_TOKEN_BYTES).toString("base64url");
}

/** The stored form of a token: sha256, hex. */
export function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** true when `raw` has the shape of a token this module issues (checked before any DB read). */
export function isTokenShaped(raw: unknown): raw is string {
  return typeof raw === "string" && TOKEN_RE.test(raw);
}

/**
 * THE reset page path, per site: the ONE place it is written. The e-mail
 * link (passwordResetLink), the proxy's Referrer-Policy / CSP for that page
 * (lib/password-reset/page-headers.ts) and tamaraHenry's V4 page route all
 * import it; a source guard (scripts/tests/site7-reset-page-headers.test.ts)
 * refuses the literal anywhere else. Vox pages are locale-prefixed (fr / en);
 * reception's auth pages are not (/login, /signup). Leads (no auth pages yet)
 * uses reception's form.
 */
export const RESET_PASSWORD_PATH = {
  reception: "/reset-password",
  vox: (locale: "fr" | "en") => `/${locale}/reset-password`,
} as const;

/** The vox locales the reset page exists in (proxy.ts VOX_LOCALES). */
export const RESET_PAGE_VOX_LOCALES = ["fr", "en"] as const;

/** The reset page path for an account of `site` reading `locale` (vox: anything but en → fr). */
export function resetPagePath(site: Site, locale: string | null | undefined): string {
  if (site === "vox") return RESET_PASSWORD_PATH.vox(locale === "en" ? "en" : "fr");
  return RESET_PASSWORD_PATH.reception;
}

/** The e-mail link: the account's site origin + the page + #token=… (never a query string). */
export function passwordResetLink(
  site: Site,
  locale: string | null | undefined,
  token: string,
  env?: Parameters<typeof siteBaseUrl>[1],
): string {
  return `${siteBaseUrl(site, env)}${resetPagePath(site, locale)}#token=${token}`;
}
