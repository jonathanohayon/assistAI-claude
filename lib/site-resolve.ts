// SITE3: the site of a request, resolved on the server.
//
// The ONLY module that reads the relay headers (x-tamara-site-host,
// x-tamara-site-proxy-secret) and the relayed client IP (x-tamara-client-ip),
// and the only one that names the downstream x-tamara-site header the proxy
// sets. A source guard (scripts/tests/site-resolve-guard.test.ts) keeps it so.
// None of these values is ever logged.
//
// Order:
//   (a) the RELAY pair: the Cloudflare Worker in front of vox.aitamara.com
//       forwards to aitamara.com with `x-tamara-site-host: <public host>` and
//       `x-tamara-site-proxy-secret: <SITE_PROXY_SECRET>`. When the secret
//       matches (constant-time), the site host is the relayed host, which must
//       be in SITE_HOSTS. SITE_PROXY_SECRET unset → the pair is ignored
//       entirely (as if absent).
//   (b) otherwise the real Host header. NEVER X-Forwarded-Host: a client can
//       set it, and the proxy (proxy.ts) overwrites it downstream.
// An unknown host, a bad secret, a relayed host outside the allow-list, or
// SITE_HOSTS unset / invalid → "reception" (= today).

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { normalizeHost, parseSiteHosts, siteForHost, siteOrigin, type Site, type SiteHostMap } from "@/lib/sites";

/** The request header proxy.ts sets (after deleting any incoming one) for the page tree. */
export const SITE_REQUEST_HEADER = "x-tamara-site";

const RELAY_HOST = "x-tamara-site-host";
const RELAY_SECRET = "x-tamara-site-proxy-secret";
const RELAY_CLIENT_IP = "x-tamara-client-ip";

/** Anything with a case-insensitive get(): Headers, next/headers' ReadonlyHeaders. */
export type HeaderBag = { get(name: string): string | null };

export type SiteEnv = {
  SITE_HOSTS?: string;
  SITE_PROXY_SECRET?: string;
  [key: string]: string | undefined;
};

export type ResolvedSite = {
  site: Site;
  /** siteOrigin(site): "https://<the site's first host>", or null (SITE_HOSTS unset / site not configured). */
  origin: string | null;
  /**
   * The allow-listed host this request is for (relayed or real Host,
   * lowercased, no port), taken from SITE_HOSTS itself; null when the host is
   * unknown or SITE_HOSTS is unset / invalid.
   */
  host: string | null;
};

// parseSiteHosts logs once per invalid value; memoised on the raw string so
// an invalid SITE_HOSTS does not log on every request.
let memo: { raw: string | undefined; map: SiteHostMap | null } | null = null;
export function siteHostMap(env: SiteEnv = process.env): SiteHostMap | null {
  const raw = env.SITE_HOSTS;
  if (!memo || memo.raw !== raw) memo = { raw, map: parseSiteHosts(raw) };
  return memo.map;
}

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

/**
 * The relay pair's verdict: "absent" (no pair, or SITE_PROXY_SECRET unset:
 * the pair is ignored), "valid", or "invalid" (a pair header is present but
 * the secret does not match).
 */
function relayState(headers: HeaderBag, env: SiteEnv): "absent" | "valid" | "invalid" {
  const expected = env.SITE_PROXY_SECRET;
  if (!expected) return "absent";
  const given = headers.get(RELAY_SECRET);
  const host = headers.get(RELAY_HOST);
  if (given == null && host == null) return "absent";
  if (given == null) return "invalid";
  // Equal-length digests: timingSafeEqual leaks neither the value nor its length.
  return timingSafeEqual(digest(given), digest(expected)) ? "valid" : "invalid";
}

const RECEPTION = (map: SiteHostMap | null): ResolvedSite => ({
  site: "reception",
  origin: siteOrigin("reception", map),
  host: null,
});

/** The site of this request, its canonical origin and its allow-listed host. Pure over (headers, env). */
export function resolveSite(headers: HeaderBag, env: SiteEnv = process.env): ResolvedSite {
  const map = siteHostMap(env);
  if (!map) return { site: "reception", origin: null, host: null };
  const carried = internalSiteHost(headers, map);
  if (carried) return carried;
  const relay = relayState(headers, env);
  if (relay === "invalid") return RECEPTION(map);
  const raw = relay === "valid" ? headers.get(RELAY_HOST) : headers.get("host");
  const site = siteForHost(raw, map);
  if (!site) return RECEPTION(map);
  // siteForHost matched, so the normalised host IS a SITE_HOSTS entry.
  return { site, origin: siteOrigin(site, map), host: normalizeHost(raw as string) };
}

/**
 * SITE5: true when this request came through the vox relay (the relay pair
 * is present and its secret matches). The proxy never applies the www → apex
 * rule to a relayed request: its public host is the relayed one, not Host.
 */
export function isRelayed(headers: HeaderBag, env: SiteEnv = process.env): boolean {
  return relayState(headers, env) === "valid";
}

/**
 * The relayed client IP: `x-tamara-client-ip`, ONLY when the relay pair is
 * valid; null otherwise (a forged header without the secret is ignored). The
 * caller (lib/rate-limit.ts clientIp) then uses today's source.
 */
export function relayedClientIp(headers: HeaderBag, env: SiteEnv = process.env): string | null {
  if (relayState(headers, env) !== "valid") return null;
  return headers.get(RELAY_CLIENT_IP)?.trim() || null;
}

// ─── The site carried on Next's INTERNAL fetches ────────────────────────
// After a server action redirects, Next fetches the target page itself at
// its private origin (http://localhost:<port>, __NEXT_PRIVATE_ORIGIN) with
// the action request's headers (app-render/action-handler.js
// createRedirectRenderResult). Its Host is then the internal one, so a vox
// request would resolve as reception and the action would answer with
// reception's page. The proxy therefore stamps every request it forwards
// with the host it resolved, SEALED (HMAC-SHA256 under a random key born in
// this process): Next forwards the stamp on its internal fetch and
// resolveSite honours it first. The key never leaves the process and the
// stamp is a request header only (the proxy drops any incoming one before
// stamping; it is never echoed in a response), so an outside request cannot
// imitate it: a missing, malformed or wrongly sealed stamp is ignored.
const INTERNAL_SITE = "x-tamara-internal-site";
const KEY_SLOT = Symbol.for("tamara.internal-site-key");

/** One key per process, shared by every bundle that loads this module. */
function internalKey(): Buffer {
  const g = globalThis as unknown as Record<symbol, Buffer | undefined>;
  return (g[KEY_SLOT] ??= randomBytes(32));
}

const seal = (host: string) => createHmac("sha256", internalKey()).update(host, "utf8").digest();

/** The verified carried host as a ResolvedSite, or null (absent / invalid / not allow-listed). */
function internalSiteHost(headers: HeaderBag, map: SiteHostMap): ResolvedSite | null {
  const raw = headers.get(INTERNAL_SITE);
  if (!raw) return null;
  const [host, mac, ...extra] = raw.split("~");
  if (!host || !mac || extra.length) return null;
  const given = Buffer.from(mac, "base64url");
  const want = seal(host);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const site = siteForHost(host, map);
  if (!site) return null;
  return { site, origin: siteOrigin(site, map), host: normalizeHost(host) };
}

/**
 * proxy.ts, on the headers it forwards: drops any incoming stamp, then
 * stamps the host this request resolved to (none for an unknown host or
 * SITE_HOSTS unset).
 */
export function stampInternalSite(headers: Headers, resolved: ResolvedSite): void {
  headers.delete(INTERNAL_SITE);
  if (resolved.host) headers.set(INTERNAL_SITE, `${resolved.host}~${seal(resolved.host).toString("base64url")}`);
}
