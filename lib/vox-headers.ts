// The headers proxy.ts sets on EVERY response it serves for the vox site
// (resolved by lib/site-resolve.ts resolveSite, never guessed from a path):
// pages, redirects, 404s and public files, served directly on the vox host
// or relayed by the Cloudflare Worker. The reception and leads sites keep
// the global headers (proxy.ts applySecurityHeaders) unchanged.
//
// API routes are outside the proxy matcher (proxy.ts config): their JSON
// responses keep today's headers. A CSP governs documents, not JSON.
//
// The CSP is lib/csp.ts strictCsp() as is: only the app's own origin, no
// third-party script, connection, frame, form target or base URL. Vox loads
// nothing from a third party today: next/font self-hosts Archivo and IBM Plex
// Mono under /_next/static/media, there is no remote image, no analytics, no
// audio, and no sign-in page yet (V4). The reset page (SITE7) keeps its own
// stricter set (base-uri 'none', no-referrer, no-store), applied after this.

import { strictCsp } from "@/lib/csp";

export const VOX_PAGE_CSP = strictCsp();

/** The headers set on every proxied response for the vox site (replacing the global CSP). */
export const VOX_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": VOX_PAGE_CSP,
  "Referrer-Policy": "strict-origin-when-cross-origin",
};
