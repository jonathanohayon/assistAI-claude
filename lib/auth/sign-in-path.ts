// THE sign-in page path, per site: the one place it is written (like
// lib/password-reset/policy.ts RESET_PASSWORD_PATH).
//
// Auth.js's `pages` (auth.ts) is one static "/login": its sign-in and error
// redirects are `${origin}/login?callbackUrl=…` / `?error=…`. Reception's
// /login is a legacy alias that settles the locale (app/login/page.tsx).
// Vox has no /login: proxy.ts maps /login and /<locale>/login on the VOX
// site to SIGN_IN_PATH.vox(locale), query kept. Leads has no auth pages of
// its own yet: it uses reception's.
import { VOX_PATHS } from "@/components/vox/routes";
import type { Site } from "@/lib/sites";

export const SIGN_IN_PATH = {
  /** Reception (and leads): /<locale>/login, or the /login alias when no locale is known. */
  reception: (locale?: string) => (locale ? `/${locale}/login` : "/login"),
  vox: (locale: "fr" | "en") => `/${locale}${VOX_PATHS.login}`,
} as const;

/**
 * Reception's "Mot de passe oublié ?" page (the reset-link request), like its
 * sign-in page: under the locale, /<locale>/forgot-password (leads: the same,
 * reception's form). Vox has its own (VOX_PATHS.forgot). The reset page itself
 * is lib/password-reset/policy.ts RESET_PASSWORD_PATH (no locale prefix).
 */
export const FORGOT_PASSWORD_PATH = {
  reception: (locale: string) => `/${locale}/forgot-password`,
} as const;

/**
 * THE "forgot password" REQUEST page of `site` in `locale` (needs no token):
 * reception and leads FORGOT_PASSWORD_PATH.reception, vox VOX_PATHS.forgot.
 * Never RESET_PASSWORD_PATH: that is the e-mailed link's token page, a dead
 * end without its #token. Read by the check-inbox page and the owner notice.
 */
export function forgotPasswordPath(site: Site, locale: string | null | undefined): string {
  if (site === "vox") return `/${voxSignInLocale(locale)}${VOX_PATHS.forgot}`;
  return FORGOT_PASSWORD_PATH.reception(locale ?? "fr");
}

/** A vox locale from any locale: en stays en, anything else (he, none) → fr. */
export function voxSignInLocale(locale: string | null | undefined): "fr" | "en" {
  return locale === "en" ? "en" : "fr";
}

/** The sign-in page path for `site` in `locale` (leads: reception's). */
export function signInPath(site: Site, locale: string): string {
  if (site === "vox") return SIGN_IN_PATH.vox(voxSignInLocale(locale));
  return SIGN_IN_PATH.reception(locale);
}

/**
 * The sign-up page path for `site` in `locale`: vox /<fr|en>/inscription,
 * reception (and leads, no pages of its own yet) /<locale>/signup.
 */
export function signUpPath(site: Site, locale: string): string {
  if (site === "vox") return `/${voxSignInLocale(locale)}${VOX_PATHS.signup}`;
  return `/${locale}/signup`;
}
