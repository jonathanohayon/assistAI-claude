// Sliding session: proxy.ts renews the session cookie on the page requests of
// a signed-in user, so auth.ts's maxAge (1 h) is an IDLE limit, not a limit
// counted from sign-in.
//
// Why the proxy: with the JWT strategy, every Auth.js session read decodes the
// token, runs callbacks.jwt (lib/auth/session-jwt.ts: the per-request pwfp +
// site check) and re-issues the cookie with a fresh 1 h expiry
// (@auth/core lib/actions/session.js). But next-auth's `auth()` called with no
// argument (server components, route handlers) DISCARDS that Set-Cookie
// (next-auth lib/index.js, the React Server Components branch). Only a response
// the framework lets us write can carry it: the proxy's.
//
// What this module does, per request:
//   1. isRenewableRequest: a GET DOCUMENT request (a full page load: the
//      browser's own navigation, not a fetch) carrying an Auth.js session
//      cookie. Not an RSC fetch: Next strips the router headers (RSC,
//      Next-Router-Prefetch) before the proxy (next/dist/server/web/adapter.js,
//      FLIGHT_HEADERS), so the proxy cannot tell a <Link> prefetch, which
//      runs without any user action, from a client navigation; both are
//      left alone. In-app client navigations and in-page work renew through
//      components/IdleWatcher.tsx instead, on real user activity
//      (lib/auth/session-keepalive.ts). API routes are outside the proxy
//      matcher; _next/* and public files are skipped here too. A request
//      without a session cookie (the worker, the crons, a visitor) returns
//      before any import or database read.
//   2. isRenewableResponse: the proxy is serving the page (next / rewrite),
//      not a redirect, a 404 or an error.
//   3. the session is read through next-auth's supported `auth({ req, res })`
//      path, with the DOWNSTREAM headers (proxy.ts downstreamHeaders: the
//      allow-listed X-Forwarded-Host / -Proto in per-host mode), so the
//      cookie name (__Secure- or not) and the origin are exactly what the
//      server components' auth() reads. callbacks.jwt runs BEFORE any
//      re-issue: a token it refuses (a changed password, another site, a
//      missing row) yields no session.
//   4. the re-issued Set-Cookie is forwarded ONLY when the read produced a
//      signed-in user. A refused or broken session forwards nothing: the
//      proxy never resurrects a session and never clears one either (the
//      page's own auth() still refuses it; a database blip during a
//      navigation cannot sign anyone out).
// Auth.js sets the session cookie without a Domain attribute: it stays
// host-only, on the host the browser asked (reception, vox or leads).
//
// Fail open: any error in the read leaves the response as it was.

/** Auth.js's session cookie, plain or __Secure-, whole or chunked (.0, .1, …). */
const SESSION_COOKIE = /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/;
// A path to a public file (/icon.svg, /robots.txt, …): same rule as proxy.ts.
const FILE_PATH = /\/[^/]+\.[a-z0-9]+$/i;

type RequestLike = {
  method: string;
  nextUrl: { pathname: string };
  headers: Headers;
  cookies: { getAll(): { name: string }[] };
};

export function hasSessionCookie(request: Pick<RequestLike, "cookies">): boolean {
  return request.cookies.getAll().some((c) => SESSION_COOKIE.test(c.name));
}

/**
 * A document request the user's browser made itself: Sec-Fetch-Dest
 * "document" (every current browser), or, without Fetch Metadata, an Accept
 * asking for HTML. A fetch (Sec-Fetch-Dest "empty": RSC navigations and
 * prefetches, API calls) is not one; nor is a browser prefetch / prerender
 * (Purpose / Sec-Purpose), which is not user activity.
 */
function isDocumentRequest(headers: Headers): boolean {
  const purpose = `${headers.get("purpose") ?? ""} ${headers.get("sec-purpose") ?? ""}`.toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("prerender")) return false;
  const dest = headers.get("sec-fetch-dest");
  if (dest !== null) return dest === "document";
  return (headers.get("accept") ?? "").toLowerCase().includes("text/html");
}

/**
 * A request whose session may be renewed: GET (never a server action, whose
 * own signIn / signOut cookies must stay the only ones), a page path (not
 * /api, not /_next, not a public file), a document request (not a fetch, not
 * a prefetch), with a session cookie.
 */
export function isRenewableRequest(request: RequestLike): boolean {
  if (request.method !== "GET") return false;
  const { pathname } = request.nextUrl;
  if (pathname === "/api" || pathname.startsWith("/api/") || pathname.startsWith("/_next/")) return false;
  if (FILE_PATH.test(pathname)) return false;
  if (!isDocumentRequest(request.headers)) return false;
  return hasSessionCookie(request);
}

/** The proxy serves the page itself: no redirect, no 404 / error. */
export function isRenewableResponse(response: Response): boolean {
  return response.status < 300 && !response.headers.get("location");
}

/**
 * Reads the session for these downstream headers. Returns whether a signed-in
 * user came out, and the Set-Cookie values the read produced.
 */
export type SessionReader = (headers: Headers) => Promise<{ signedIn: boolean; setCookies: string[] }>;

/** The real reader: next-auth's `auth({ req, res })` (lazy import: only signed-in page requests load it). */
export const readWithAuthJs: SessionReader = async (headers) => {
  const { auth } = await import("@/auth");
  const res = { headers: new Headers() };
  // next-auth's "API Routes" branch: it reads the session for req.headers and
  // appends the re-issued Set-Cookie to res.headers (next-auth lib/index.js).
  const session = (await (auth as unknown as (ctx: { req: { headers: Headers }; res: { headers: Headers } }) => Promise<unknown>)({
    req: { headers },
    res,
  })) as { user?: { id?: unknown } } | null;
  const signedIn = typeof session?.user?.id === "string" && session.user.id.length > 0;
  return { signedIn, setCookies: res.headers.getSetCookie() };
};

/**
 * Appends the renewed session cookie to `response` when the request and the
 * response qualify and the session is still valid. Returns `response`.
 */
export async function renewSession<R extends Response>(
  request: RequestLike,
  downstream: () => Headers,
  response: R,
  read: SessionReader = readWithAuthJs,
): Promise<R> {
  if (!isRenewableRequest(request) || !isRenewableResponse(response)) return response;
  try {
    const { signedIn, setCookies } = await read(downstream());
    if (!signedIn) return response;
    // Only the session cookie (its chunks included) is ever forwarded.
    for (const c of setCookies) {
      if (SESSION_COOKIE.test(c.slice(0, c.indexOf("=")))) response.headers.append("set-cookie", c);
    }
  } catch {
    /* fail open: the page is served without a renewed cookie */
  }
  return response;
}
