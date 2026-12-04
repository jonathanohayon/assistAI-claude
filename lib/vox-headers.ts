// The headers proxy.ts sets on EVERY response it serves for the vox site
// (resolved by lib/site-resolve.ts resolveSite, never guessed from a path):
// pages, redirects, 404s and public files, served directly on the vox host
// or relayed by the Cloudflare Worker. The reception and leads sites keep
// the global headers (proxy.ts applySecurityHeaders) unchanged.
//
// API routes are outside the proxy matcher (proxy.ts config): their JSON
// responses keep today's headers. A CSP governs documents, not JSON.
//
// The CSP is lib/csp.ts strictCsp() plus ONE vox directive: media-src 'self'
// (J3: the landing's "Écouter un appel" plays a same-origin /vox/ sample;
// media already fell back to default-src 'self', the directive makes it
// explicit and keeps it own-origin if default-src ever changes). Only the
// app's own origin, no third-party script, connection, frame, media, form
// target or base URL. Vox loads nothing from a third party: next/font
// self-hosts Archivo and IBM Plex Mono under /_next/static/media, there is
// no remote image and no analytics. The shared builder's base is unchanged:
// the reset page's and reception's policies do not get media-src. The reset page (SITE7) keeps its own
// stricter set (base-uri 'none', no-referrer, no-store), applied after this.

import { strictCsp } from "@/lib/csp";

/** The vox-only additions to the strict base (lib/csp.ts). */
export const VOX_CSP_OVERRIDES = { "media-src": ["'self'"] } as const;

export const VOX_PAGE_CSP = strictCsp(VOX_CSP_OVERRIDES);

/** The headers set on every proxied response for the vox site (replacing the global CSP). */
export const VOX_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": VOX_PAGE_CSP,
  "Referrer-Policy": "strict-origin-when-cross-origin",
};
