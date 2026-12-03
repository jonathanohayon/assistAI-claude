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

import { NextRequest } from "next/server";

import { noteRelayRefused, relayRefusedInit } from "@/lib/relay-refusal";
import { relayClaimInvalid, resolveSite, siteHostMap, type HeaderBag, type SiteEnv } from "@/lib/site-resolve";
import { siteForHost, siteOrigin } from "@/lib/sites";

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
 */
export function withSiteAuthOrigin(handler: Handler, env: () => AuthEnv = () => process.env): Handler {
  return async (req) => {
    const e = env();
    if (relayClaimInvalid(req.headers, e)) {
      void noteRelayRefused();
      return new Response(null, relayRefusedInit());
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
