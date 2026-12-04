// SITE3: the auth origin follows the site of the request.
//
// Auth.js derives EVERY URL of a flow from the origin of the request it is
// handed: the provider callback (the Google redirect_uri,
// `${origin}${basePath}/callback/google`), the error / sign-in page
// redirects, and `baseUrl` of the redirect callback (post-sign-in Location).
// Today AUTH_URL pins that origin to ONE host: next-auth's reqWithEnvURL
// rewrites every handler request to AUTH_URL, and createActionURL (the
// server-side signIn / signOut / update) uses AUTH_URL before any header.
//
// Per-host mode is ON only when SITE_HOSTS is valid AND AUTH_URL /
// NEXTAUTH_URL are unset. Otherwise every function here is the identity /
// Auth.js's own default, byte for byte (so the ops order is: register every
// per-host Google callback URI, deploy, THEN unset AUTH_URL).
//
// In per-host mode the origin is built from the allow-list, never from the
// incoming Host or X-Forwarded-Host:
//   - handler requests (/api/admin/auth/*, not proxied): withSiteAuthOrigin
//     rewrites the request URL to `https://<allow-listed host>` (the relayed
//     host, or the real Host when it is in SITE_HOSTS), else to reception's
//     canonical origin (an unknown host: exactly what AUTH_URL did);
//   - server actions (page routes): proxy.ts overwrites X-Forwarded-Host with
//     the same allow-listed host (and X-Forwarded-Proto with https), so
//     createActionURL builds the same origin;
//   - siteRedirect: the post-sign-in / sign-out redirect stays on that origin;
//     any other origin (absolute URL, protocol-relative "//x") is refused and
//     replaced by the origin itself (the open-redirect guard).
// Cookies are untouched: Auth.js sets none with a Domain attribute, so the
// session stays host-only (a reception cookie is never sent to vox).
//
// While per-host mode is OFF (AUTH_URL / NEXTAUTH_URL set: prod until ops
// stage 2), every Auth.js URL is on AUTH_URL's origin (reception): a Google
// start on vox would send Google a reception redirect_uri, so the callback
// runs on reception (currentSite() = reception there) and creates a RECEPTION
// account. siteAuthAvailable(site) is the ONE predicate that refuses such a
// flow on a non-reception site, at its START, before any redirect or write:
//   - the Auth.js routes (withSiteAuthOrigin): signin/* and callback/* → 404,
//     empty, no Location, no cookie;
//   - the server actions (siteGuardedSignIn, auth.ts signIn): signIn("google")
//     and any signIn that would redirect (its Location is on AUTH_URL's
//     origin) → AUTH_UNAVAILABLE, nothing called;
//   - google-sign-in.ts (the provisioning callback), a second line.
// A credentials signIn with redirect: false stays allowed: it runs on the
// request's site (authorize reads currentSite()), its cookie is host-only and
// it emits no Location (measured: scripts/tests/site-auth.test.ts).

import { NextRequest } from "next/server";

import { noteRelayRefused, relayRefusedInit } from "@/lib/relay-refusal";
import { relayClaimInvalid, resolveSite, siteHostMap, type HeaderBag, type SiteEnv } from "@/lib/site-resolve";
import { siteForHost, siteOrigin, type Site } from "@/lib/sites";

/** auth.ts basePath (the Auth.js route handlers). */
export const AUTH_BASE_PATH = "/api/admin/auth";

/** An Auth.js route that starts or completes a sign-in (signin/*, callback/*). */
function isAuthFlowPath(pathname: string): boolean {
  if (!pathname.startsWith(`${AUTH_BASE_PATH}/`)) return false;
  const action = pathname.slice(AUTH_BASE_PATH.length).replace(/^\/+/, "").split("/")[0];
  return action === "signin" || action === "callback";
}

/**
 * The neutral outcome of a server action refused by siteAuthAvailable: no
 * redirect, nothing written. The page shows a calm "not available yet".
 */
export const AUTH_UNAVAILABLE = Object.freeze({ ok: false, error: "auth_unavailable" } as const);
export type AuthUnavailable = typeof AUTH_UNAVAILABLE;

export function isAuthUnavailable(v: unknown): v is AuthUnavailable {
  return !!v && typeof v === "object" && (v as { error?: unknown }).error === AUTH_UNAVAILABLE.error && (v as { ok?: unknown }).ok === false;
}

type AuthEnv = SiteEnv & { AUTH_URL?: string; NEXTAUTH_URL?: string };

/**
 * Per-host auth is on: SITE_HOSTS valid AND listing reception (its first host
 * is the origin of every unknown host, as AUTH_URL was), and no AUTH_URL /
 * NEXTAUTH_URL pinning the origin.
 */
export function perHostAuth(env: AuthEnv = process.env): boolean {
  return !!siteOrigin("reception", siteHostMap(env)) && !env.AUTH_URL && !env.NEXTAUTH_URL;
}

/**
 * THE predicate: can a sign-in / sign-up flow run on `site`? Reception: always
 * (unchanged in every mode). Any other site: only in per-host mode, where its
 * URLs are on its own origin; while AUTH_URL pins them to reception, never.
 */
export function siteAuthAvailable(site: Site, env: AuthEnv = process.env): boolean {
  return site === "reception" || perHostAuth(env);
}

/**
 * The auth origin of a request in per-host mode: `https://<allow-listed host>`
 * (the relayed or real host, as listed in SITE_HOSTS), else reception's
 * canonical origin. null when per-host mode is off (or reception is not in
 * SITE_HOSTS and the host is unknown).
 */
export function authOrigin(headers: HeaderBag, env: AuthEnv = process.env): string | null {
  if (!perHostAuth(env)) return null;
  const r = resolveSite(headers, env);
  if (r.host) return `https://${r.host}`;
  return siteOrigin("reception", siteHostMap(env));
}

type Handler = (req: NextRequest) => Promise<Response>;

/**
 * Wraps the Auth.js route handlers: the request URL takes the auth origin
 * (per-host mode only). A refused relay claim (lib/site-resolve.ts
 * relayClaimInvalid: SITE_PROXY_SECRET set, wrong / missing secret) is
 * answered 421 before any handler runs, in every mode (lib/relay-refusal.ts).
 * A sign-in route (signin/*, callback/*) on a site where siteAuthAvailable is
 * false is answered 404 (empty, no Location, no cookie) before any handler.
 */
export function withSiteAuthOrigin(handler: Handler, env: () => AuthEnv = () => process.env): Handler {
  return async (req) => {
    const e = env();
    if (relayClaimInvalid(req.headers, e)) {
      void noteRelayRefused();
      return new Response(null, relayRefusedInit());
    }
    if (isAuthFlowPath(req.nextUrl.pathname) && !siteAuthAvailable(resolveSite(req.headers, e).site, e)) {
      return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
    }
    const origin = authOrigin(req.headers, e);
    if (!origin) return handler(req);
    const { href, origin: reqOrigin } = req.nextUrl;
    // Same technique as next-auth's own reqWithEnvURL (lib/env.js).
    return handler(new NextRequest(href.replace(reqOrigin, origin), req));
  };
}

/** Auth.js's default redirect callback (@auth/core lib/init.js), verbatim. */
function defaultRedirect({ url, baseUrl }: { url: string; baseUrl: string }): string {
  if (url.startsWith("/")) return `${baseUrl}${url}`;
  else if (new URL(url).origin === baseUrl) return url;
  return baseUrl;
}

/**
 * auth.ts → callbacks.redirect. Per-host mode off → Auth.js's default.
 * On → the target origin is `baseUrl` when its host is in SITE_HOSTS (the
 * handler wrapper / proxy put the allow-listed origin there), else
 * reception's canonical origin; a relative path lands on it, an absolute URL
 * is kept only on that very origin, anything else → the origin itself.
 */
export function siteRedirect(params: { url: string; baseUrl: string }, env: AuthEnv = process.env): string {
  if (!perHostAuth(env)) return defaultRedirect(params);
  const map = siteHostMap(env);
  let target: string | null = null;
  try {
    const b = new URL(params.baseUrl);
    if (b.protocol === "https:" && !b.port && siteForHost(b.hostname, map)) target = b.origin;
  } catch {
    /* an unparsable baseUrl falls back to reception */
  }
  target ??= siteOrigin("reception", map);
  if (!target) return defaultRedirect(params);
  let parsed: URL;
  try {
    // Resolving against the target turns "/x" into target/x and exposes
    // "//evil.example" or "/\\evil.example" as a foreign origin.
    parsed = new URL(params.url, target);
  } catch {
    return target;
  }
  return parsed.origin === target ? parsed.href : target;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySignIn = (provider?: any, options?: any, ...rest: any[]) => Promise<any>;

/**
 * auth.ts → signIn (every server action). On a site where siteAuthAvailable
 * is false it refuses, before Auth.js runs: signIn("google") (the start of an
 * OAuth round-trip on AUTH_URL's origin) and any signIn that redirects (its
 * Location is on AUTH_URL's origin), returning AUTH_UNAVAILABLE. A
 * credentials signIn with redirect: false passes (it stays on this site).
 */
export function siteGuardedSignIn<F extends AnySignIn>(
  signIn: F,
  deps: { site: () => Promise<Site>; env?: () => AuthEnv },
): F {
  const guarded = async (provider?: unknown, options?: unknown, ...rest: unknown[]) => {
    const redirects = !(options && typeof options === "object" && !(options instanceof FormData) && (options as { redirect?: unknown }).redirect === false);
    if ((provider === "google" || redirects) && !siteAuthAvailable(await deps.site(), (deps.env ?? (() => process.env))())) {
      return AUTH_UNAVAILABLE;
    }
    return signIn(provider, options, ...rest);
  };
  return guarded as F;
}
