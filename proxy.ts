import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";

import { routing } from "./i18n/routing";
import { resolveSite, SITE_REQUEST_HEADER, type ResolvedSite } from "./lib/site-resolve";

const intlMiddleware = createMiddleware(routing);
// SITE3: Vox Tamara speaks French and English only (Hebrew later): its
// locale is settled among those two, so a reception NEXT_LOCALE=he cookie or
// an Accept-Language: he never sends a vox visitor to a /he it does not have.
const VOX_LOCALES = ["fr", "en"] as const;
const voxIntlMiddleware = createMiddleware({
  locales: VOX_LOCALES,
  defaultLocale: "fr",
  localePrefix: routing.localePrefix,
});

// Locale-prefixed marketing routes handled by next-intl. Everything else
// (dashboard, login, admin, api, …) is not locale-prefixed.
const MARKETING = /^\/(?:$|(?:fr|he|en)(?:\/|$))/;

// SITE3: the internal tree of the vox site (app/vox-site/[locale]/…). Reached
// ONLY through the rewrite below; a request whose own path is under it, on
// any host, is answered 404 (a rewrite is never run through the proxy again,
// so every /vox-site path the proxy sees came from outside). Matched
// case-insensitively and after percent-decoding, so /VOX-SITE or
// /vox%2Dsite cannot slip past.
export const VOX_TREE = "/vox-site";
function isVoxTreePath(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    /* an undecodable path is checked as is */
  }
  p = p.toLowerCase();
  return p === VOX_TREE || p.startsWith(`${VOX_TREE}/`);
}

// A path to a public file (/icon.svg, /robots.txt, …): never locale-routed.
const FILE_PATH = /\/[^/]+\.[a-z0-9]+$/i;

// Security headers applied to every response.
// HSTS without `preload` on purpose — preload is hard to reverse.
function applySecurityHeaders(response: NextResponse) {
  response.headers.set(
    "Strict-Transport-Security",
    "max-age=63072000; includeSubDomains",
  );
  response.headers.set("Content-Security-Policy", "upgrade-insecure-requests");
  return response;
}

// Railway proxies :443 (public) → :8080 (internal). next-intl builds
// redirects from request.nextUrl which includes the internal port → the
// browser hits https://host:8080 and gets ECONNREFUSED. Strip the port so
// Location uses the protocol default (443 for https).
function stripLocationPort(response: NextResponse) {
  const location = response.headers.get("location");
  if (location) {
    try {
      const url = new URL(location);
      if (url.port) {
        url.port = "";
        response.headers.set("location", url.toString());
      }
    } catch {
      /* keep original Location if it isn't a valid URL */
    }
  }
  return response;
}

/**
 * The request headers the app sees downstream (SITE3):
 *   - any incoming x-tamara-site is DELETED, then set to the resolved site
 *     (always, on every proxied route: a client can never choose it);
 *   - when the request is for an allow-listed host, X-Forwarded-Host is
 *     overwritten with that host (from SITE_HOSTS) and X-Forwarded-Proto
 *     with https, so next-intl's redirects, Next's server-action origin check
 *     and Auth.js's createActionURL all see the site's public host, never a
 *     client-supplied one. Unknown host / SITE_HOSTS unset → untouched.
 */
function downstreamHeaders(request: NextRequest, resolved: ResolvedSite): Headers {
  const headers = new Headers(request.headers);
  headers.delete(SITE_REQUEST_HEADER);
  headers.set(SITE_REQUEST_HEADER, resolved.site);
  if (resolved.host) {
    headers.set("x-forwarded-host", resolved.host);
    headers.set("x-forwarded-proto", "https");
  }
  return headers;
}

function notFound() {
  return applySecurityHeaders(new NextResponse(null, { status: 404 }));
}

export default function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isVoxTreePath(pathname)) return notFound();

  const resolved = resolveSite(request.headers);
  const headers = downstreamHeaders(request, resolved);
  // next-intl copies request.headers into its own override, so it gets the
  // cleaned set through a request clone (same URL, same cookies).
  const cleaned = new NextRequest(request.url, { headers, method: "GET" });

  if (resolved.site === "vox" && !FILE_PATH.test(pathname)) {
    const response = voxIntlMiddleware(cleaned);
    if (response.headers.get("location")) return applySecurityHeaders(stripLocationPort(response));
    // The locale is settled (localePrefix "always": the path starts with it).
    const [, locale, ...rest] = pathname.split("/");
    if (!(VOX_LOCALES as readonly string[]).includes(locale)) return notFound();
    const target = new URL(
      `${VOX_TREE}/${locale}${rest.length ? `/${rest.join("/")}` : ""}${request.nextUrl.search}`,
      request.url,
    );
    const intlHeaders = new Headers(headers);
    const settled = response.headers.get("x-middleware-request-x-next-intl-locale");
    intlHeaders.set("x-next-intl-locale", settled ?? locale);
    const rewrite = NextResponse.rewrite(target, { request: { headers: intlHeaders } });
    // Keep next-intl's NEXT_LOCALE cookie; drop its Link header (hreflang
    // alternates for the reception locales: a site never points at another).
    for (const c of response.headers.getSetCookie()) rewrite.headers.append("set-cookie", c);
    return applySecurityHeaders(rewrite);
  }

  if (MARKETING.test(pathname)) {
    return applySecurityHeaders(stripLocationPort(intlMiddleware(cleaned)));
  }

  return applySecurityHeaders(NextResponse.next({ request: { headers } }));
}

export const config = {
  // Run on every page route except Next internals and static assets, so the
  // security headers cover the whole app (not just marketing pages).
  //
  // `api` is excluded on purpose: API routes own their responses (NextAuth
  // handlers under /api/admin/auth/* set/rotate the session cookie, others
  // stream). Wrapping them in the proxy's NextResponse.next() + injected CSP/
  // HSTS headers breaks those framework responses → /api/livekit/web-token and
  // the rest started returning 401. Browsers honor HSTS origin-wide from the
  // HTML responses, so API routes don't need it anyway.
  // SITE3: API routes never read x-tamara-site (a source guard); they call
  // resolveSite(headers) themselves.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
