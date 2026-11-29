// SITE7: the headers the server guarantees on the password-reset PAGE (the
// screen is tamaraHenry's V4; this is the server's part). proxy.ts reads it
// on every page request.
//
// The page holds a live reset token in location.hash. So:
//   - Referrer-Policy: no-referrer: no request from that page (a link, an
//     image, a font) ever names the page's URL to anyone;
//   - a Content-Security-Policy that allows NO third-party script (nor any
//     third-party connection, frame, form target or base URL): only the
//     app's own origin. 'unsafe-inline' stays for scripts and styles because
//     Next's App Router inlines its hydration payload (no nonce pipeline
//     today); inline code is the app's own, never a third party's.
// The app's global CSP (proxy.ts applySecurityHeaders) is only
// "upgrade-insecure-requests": it does NOT forbid third-party scripts, so
// this path gets its own, replacing it.

import { RESET_PAGE_VOX_LOCALES, RESET_PASSWORD_PATH } from "@/lib/password-reset/policy";

// Every PUBLIC path of the reset page, from the one constant: reception's,
// and vox's per locale. (The reception path is also matched under a vox
// host: vox's next-intl then redirects it to /fr/…, and that redirect gets
// the headers too.)
const RESET_PAGE_PATHS: ReadonlySet<string> = new Set(
  [RESET_PASSWORD_PATH.reception, ...RESET_PAGE_VOX_LOCALES.map((l) => RESET_PASSWORD_PATH.vox(l))].map((p) => p.toLowerCase()),
);

/** true when `pathname` (the PUBLIC path the proxy sees) is the reset page; a trailing slash and case are ignored. */
export function isResetPagePath(pathname: string): boolean {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return RESET_PAGE_PATHS.has(p.toLowerCase());
}

export const RESET_PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

/** The headers set on every response for the reset page (replacing the global CSP). */
export const RESET_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": RESET_PAGE_CSP,
  "Cache-Control": "no-store",
};
