import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";

import { VOX_DEFAULT_LOCALE } from "./components/vox/locales";
import { routing } from "./i18n/routing";
import { renewSession } from "./lib/auth/session-renewal";
import { isResetPagePath, RESET_PAGE_HEADERS } from "./lib/password-reset/page-headers";
import { SIGN_IN_PATH, voxSignInLocale } from "./lib/auth/sign-in-path";
import { siteOrigin, type Site } from "./lib/sites";
import { siteAppUrl } from "./lib/site-url";
import { MOVED_OFFERS, movedDoorSignupUrl, movedOffReception, siteOpen, sitesLive, type MovedOffer } from "./lib/sites-live";
import { voxPageHeaders } from "./lib/vox-headers";
import { isServedFilePath } from "./lib/public-files";
import { VOX_FAVICON } from "./lib/vox-icon";
import { VOX_METADATA_FILES } from "./lib/vox-metadata-files";
import { noteRelayRefused, relayRefusedInit } from "./lib/relay-refusal";
import { isRelayed, relayClaimInvalid, resolveSite, siteHostMap, SITE_REQUEST_HEADER, stampInternalSite, type ResolvedSite } from "./lib/site-resolve";

const intlMiddleware = createMiddleware(routing);
// SITE3: Vox Tamara speaks French and English only (Hebrew later): its
// locale is settled among those two, so a reception NEXT_LOCALE=he cookie or
// an Accept-Language: he never sends a vox visitor to a /he it does not have.
// SITE5: adding "he" here (once vox speaks Hebrew) also retires the vox
// /he → /fr redirect below, which only fires for a locale not in this list.
export const VOX_LOCALES = ["fr", "en"] as const;
// The default vox locale has ONE source (components/vox/locales.ts, an
// import-free module): the hreflang x-default of the vox pages reads it too.
const voxIntlMiddleware = createMiddleware({
  locales: VOX_LOCALES,
  defaultLocale: VOX_DEFAULT_LOCALE,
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
  carrySite(headers, resolved);
  if (resolved.host) {
    headers.set("x-forwarded-host", resolved.host);
    headers.set("x-forwarded-proto", "https");
  }
  return headers;
}

// The resolved host, sealed, rides on every forwarded request, so Next's own
// internal fetch after a server-action redirect (to its private origin,
// http://localhost:<port>) resolves to the SAME site, never to reception
// (lib/site-resolve.ts stampInternalSite).
function carrySite(headers: Headers, resolved: ResolvedSite): void {
  stampInternalSite(headers, resolved);
}

// ─── SITE5: host routing ────────────────────────────────────────────────
// Every rule below needs a valid SITE_HOSTS and a request for an
// allow-listed host (resolved.host); SITE_HOSTS unset → none fires (today).

// SITES_LIVE parsing and the open-site rule live in lib/sites-live.ts
// (re-exported here for the existing callers and tests).
export { sitesLive };

// The reception pages that move to their own site once it is live: the
// SAME map and switch as every other SITE11 narrowing (lib/sites-live.ts).
const MOVED_PAGES: Readonly<Record<MovedOffer, Site>> = MOVED_OFFERS;
// [locale]/(connect|sales)[/rest], the locale optional (next-intl adds it).
const MOVED_PATH = /^(?:\/(fr|he|en))?\/(connect|sales)(\/.*)?$/;
// Reception's sign-up page, the locale optional (/signup redirects to it).
const SIGNUP_PATH = /^(?:\/(fr|he|en))?\/signup\/?$/;
// Auth.js's static sign-in / error page (auth.ts pages), the locale optional.
const AUTH_LOGIN_PATH = /^(?:\/(fr|he|en))?\/login\/?$/;
// A reception locale prefix; on vox, the ones outside VOX_LOCALES (/he, /he/…) redirect.
const VOX_MISSING_LOCALE = /^\/(fr|he|en)(\/.*)?$/;

function redirectTo(location: string, status: 307 | 308) {
  return applySecurityHeaders(NextResponse.redirect(location, status));
}

/**
 * The SITE5 redirect for this request, or null:
 *   1. a non-first host of its site (www.aitamara.com) → 308 to the site's
 *      first host (siteOrigin), same path + query; never for a relayed request;
 *   2. the vox site, Auth.js's sign-in / error page (/login, /<locale>/login)
 *      → ONE 307 to vox's own (SIGN_IN_PATH.vox: /<locale>/connexion), the
 *      query kept (callbackUrl, error, notice); he or no locale → fr;
 *   3. the vox site, a locale vox does not have (/he, /he/…) → ONE 307 to
 *      /fr/… on the vox host, the rest of the path + query kept;
 *   4. reception /connect and /sales → 308 to the vox / leads site, only when
 *      that site is in SITES_LIVE and in SITE_HOSTS:
 *        /<locale>/connect/<rest> → https://<vox>/<locale>/<rest>
 *          (a locale vox lacks, he, becomes fr),
 *        /connect/<rest> (no locale) → https://<vox>/<rest> (vox settles the locale),
 *        /<locale>/sales/<rest> → https://<leads>/<locale>/<rest>, likewise.
 */
function site5Redirect(request: NextRequest, resolved: ResolvedSite): NextResponse | null {
  const map = siteHostMap();
  if (!map || !resolved.host) return null;
  const { pathname, search } = request.nextUrl;

  const first = map.hosts[resolved.site]?.[0];
  if (resolved.origin && first !== resolved.host && !isRelayed(request.headers)) {
    return redirectTo(`${resolved.origin}${pathname}${search}`, 308);
  }

  if (resolved.site === "vox") {
    const login = AUTH_LOGIN_PATH.exec(pathname);
    if (login) {
      return redirectTo(`https://${resolved.host}${SIGN_IN_PATH.vox(voxSignInLocale(login[1]))}${search}`, 307);
    }
    const m = VOX_MISSING_LOCALE.exec(pathname);
    if (m && !(VOX_LOCALES as readonly string[]).includes(m[1])) {
      return redirectTo(`https://${resolved.host}/${VOX_DEFAULT_LOCALE}${m[2] ?? ""}${search}`, 307);
    }
  }

  if (resolved.site === "reception") {
    const m = MOVED_PATH.exec(pathname);
    const offer = m?.[2] as MovedOffer | undefined;
    const target = offer ? MOVED_PAGES[offer] : undefined;
    const origin = offer && target && movedOffReception(offer) ? siteOrigin(target, map) : null;
    if (m && target && origin) {
      let locale = m[1];
      if (locale && target === "vox" && !(VOX_LOCALES as readonly string[]).includes(locale)) locale = VOX_DEFAULT_LOCALE;
      const rest = m[3] ?? "";
      const path = locale ? `/${locale}${rest}` : rest || "/";
      return redirectTo(`${origin}${path}${search}`, 308);
    }
    // SITE11 (VP): a sign-up through a live sister site's door (door=connect
    // once vox is live, door=sales once leads is live) goes to that site's
    // sign-up (308, query kept, its locale rule), never to reception's.
    const signup = SIGNUP_PATH.exec(pathname);
    const doorUrl = signup ? movedDoorSignupUrl(request.nextUrl.searchParams.get("door"), signup[1], search) : null;
    if (doorUrl) return redirectTo(doorUrl, 308);
  }
  return null;
}

// no-store: without a Cache-Control, the CDN in front of vox keeps the 404 of a picture and tells browsers to keep it
// for hours, so a file asked for just before its deploy stayed « missing » after it.
function notFound() {
  return applySecurityHeaders(new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } }));
}

// The admin lives at /admin (no locale), on reception only. A locale-prefixed
// /{fr,en,he}/admin[/…] is sent (307, query kept) to /admin[/…]; /admin's own
// gate then decides. On the VOX site there is no admin: /admin and
// /<locale>/admin[/…] answer ONE 404 (the vox locale middleware used to send
// /admin → /fr/admin and the old next.config redirect /fr/admin → /admin:
// a loop). `/fr/admin-foo`, `/fr/admins`, `/fr/dashboard/admin` never match.
// Case-insensitive, as next.config redirects were. Temporary (307): a 308 is
// cached forever.
const LOCALE_ADMIN_PATH = /^\/(fr|en|he)\/admin(\/.*)?$/i;
const ADMIN_PATH = /^\/admin(\/.*)?$/i;
/**
 * The TRUSTED public origin for a proxy-built redirect: the resolved site's
 * canonical origin when SITE_HOSTS is set (www → the apex), else APP_URL's
 * origin (siteAppUrl). NEVER a request header (Host / X-Forwarded-Host are client-sendable:
 * a forged one would make an open redirect). null when neither is configured
 * (no redirect then).
 */
function publicOrigin(resolved: ResolvedSite): string | null {
  if (resolved.origin) return resolved.origin;
  try {
    // lib/site-url.ts is the one APP_URL reader (site4-links-guard).
    const u = new URL(siteAppUrl(resolved.site) ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

function adminRoute(request: NextRequest, resolved: ResolvedSite): NextResponse | null {
  const { pathname, search } = request.nextUrl;
  if (resolved.site === "vox") {
    return ADMIN_PATH.test(pathname) || LOCALE_ADMIN_PATH.test(pathname) ? notFound() : null;
  }
  const m = LOCALE_ADMIN_PATH.exec(pathname);
  if (!m) return null;
  // The PUBLIC origin, never request.url: behind Railway's edge request.url is
  // the INTERNAL origin (http://localhost:8080), and a Location built from it
  // sent the visitor to https://localhost/admin (#513, measured in prod). A
  // relative Location is not an option here: Next's proxy adapter parses
  // Location as an absolute URL (500 on a production build).
  const origin = publicOrigin(resolved);
  if (!origin) return null;
  return applySecurityHeaders(NextResponse.redirect(`${origin}/admin${m[2] ?? ""}${search}`, 307));
}

// On the VOX site, a path that looks like a file (/fr/x.png, /fr/robots.txt,
// /x.txt) but is not a real public file (lib/public-files.ts) answers a plain
// 404: it never falls through to reception's [locale] tree (and its
// not-found page). Real files and /_next/* are served as before.
function voxFileRoute(pathname: string, resolved: ResolvedSite): NextResponse | null {
  if (resolved.site !== "vox" || !FILE_PATH.test(pathname)) return null;
  return isServedFilePath(pathname) || VOX_METADATA_FILES.includes(pathname) ? null : notFound();
}

// On the VOX site, /sitemap.xml and /robots.txt (exactly) are the vox
// sitemap and robots (app/vox-site/sitemap.ts, app/vox-site/robots.txt/route.ts;
// app/vox-site/sitemap-source.ts), reached by a rewrite carrying the
// downstream headers (the site header they check). Reception and leads never
// match: their /sitemap.xml and /robots.txt are unchanged (no app-root
// sitemap / robots: Next's own 404). A direct /vox-site/… request is the
// VOX_TREE 404 like every /vox-site path.
function voxMetadataRoute(request: NextRequest, resolved: ResolvedSite): NextResponse | null {
  const { pathname } = request.nextUrl;
  if (resolved.site !== "vox" || !VOX_METADATA_FILES.includes(pathname)) return null;
  const target = new URL(`${VOX_TREE}${pathname}`, request.url);
  return applySecurityHeaders(NextResponse.rewrite(target, { request: { headers: downstreamHeaders(request, resolved) } }));
}

// /favicon.ico, the address a browser asks when a page links no icon: vox's own
// file on the vox site. Everywhere else the request goes on untouched (no
// header added, no session read), as when the matcher left it out.
const FAVICON_PATH = "/favicon.ico";
function faviconRoute(request: NextRequest): NextResponse {
  if (relayClaimInvalid(request.headers) || resolveSite(request.headers).site !== "vox") return NextResponse.next();
  return applySecurityHeaders(NextResponse.rewrite(new URL(VOX_FAVICON, request.url)));
}

// SITE7: the password-reset page (a live token in its URL fragment) gets
// Referrer-Policy: no-referrer and a CSP with no third-party script, on
// every response for its PUBLIC paths (lib/password-reset/policy.ts
// RESET_PASSWORD_PATH: reception's, and vox's per locale), whether it is
// served directly, rewritten to the /vox-site tree, or redirected (vox's
// unprefixed form → its /fr form). Set
// here, after routing, because the proxy is the one place that sees the
// public path of the rewritten vox page (next.config headers() would match
// the rewrite target instead). lib/password-reset/page-headers.ts.
//
// Every response for the VOX site (resolveSite, the same verdict route()
// uses: real Host or a valid relay pair) gets lib/vox-headers.ts's strict CSP
// and Referrer-Policy, whatever route() answered (rewrite, redirect, 404,
// public file); the reset page's stricter set is applied after it. Reception
// and leads keep the global headers, byte for byte. SITE_HOSTS unset → no
// request resolves to vox, and the vox tree is unreachable (requireVox 404s).
//
// Sliding session (lib/auth/session-renewal.ts): a GET document request of a
// signed-in user that the proxy serves (no redirect, no 404) gets the
// re-issued session cookie, read with the same downstream headers the app
// sees, so 1 h is an IDLE limit. A request without a session cookie returns
// before any session read. The site headers below are set after it, as
// before.
//
// A request that claims the vox relay with a wrong or missing secret (or a
// secret without a relayed host) while SITE_PROXY_SECRET is set is answered
// 421 Misdirected Request, empty and no-store, FIRST: no session read, no
// rewrite, no redirect, no page. One admin alert per day
// (lib/relay-refusal.ts). SITE_PROXY_SECRET unset → never (today).
export default async function middleware(request: NextRequest) {
  if (request.nextUrl.pathname === FAVICON_PATH) return faviconRoute(request);
  if (relayClaimInvalid(request.headers)) {
    void noteRelayRefused();
    return applySecurityHeaders(new NextResponse(null, relayRefusedInit()));
  }
  const response = await renewSession(request, () => downstreamHeaders(request, resolveSite(request.headers)), route(request));
  if (resolveSite(request.headers).site === "vox") {
    for (const [k, v] of Object.entries(voxPageHeaders(process.env.LIVEKIT_URL))) response.headers.set(k, v);
    dropIntlLink(response);
  }
  if (isResetPagePath(request.nextUrl.pathname)) {
    for (const [k, v] of Object.entries(RESET_PAGE_HEADERS)) response.headers.set(k, v);
  }
  return response;
}

// next-intl's `Link` header lists the hreflang alternates of the RECEPTION
// locales: a vox response never carries it (rewrite, redirect, 404, any).
function dropIntlLink(response: Response): void {
  response.headers.delete("link");
}

function route(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (isVoxTreePath(pathname)) return notFound();

  const resolved = resolveSite(request.headers);
  // SITE10: the leads site lands INERT. Until SITES_LIVE names it, every
  // page of the leads host answers 404 (no landing, no sign-up, no sign-in,
  // no dashboard), before any redirect or rewrite. Reception and vox never
  // reach this line with a closed verdict (lib/sites-live.ts siteOpen).
  if (!siteOpen(resolved.site)) return notFound();
  const admin = adminRoute(request, resolved);
  if (admin) return admin;
  const file = voxFileRoute(pathname, resolved);
  if (file) return file;
  const moved = site5Redirect(request, resolved);
  if (moved) return moved;
  const metadataFile = voxMetadataRoute(request, resolved);
  if (metadataFile) return metadataFile;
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
  // /favicon.ico is named on its own: only the vox site answers it (faviconRoute).
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)", "/favicon.ico"],
};
