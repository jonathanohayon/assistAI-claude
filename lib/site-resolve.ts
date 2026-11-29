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

import { createHash, timingSafeEqual } from "node:crypto";

import { parseSiteHosts, siteForHost, siteOrigin, type Site, type SiteHostMap } from "@/lib/sites";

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
  const relay = relayState(headers, env);
  if (relay === "invalid") return RECEPTION(map);
  const raw = relay === "valid" ? headers.get(RELAY_HOST) : headers.get("host");
  const site = siteForHost(raw, map);
  if (!site) return RECEPTION(map);
  // The host string comes from the allow-list, not from the header.
  const host = map.hosts[site]?.find((h) => siteForHost(raw, map) === site && h === normalizedKnown(raw, map)) ?? null;
  return { site, origin: siteOrigin(site, map), host };
}

/** The allow-list entry matching `raw` (siteForHost already said it exists). */
function normalizedKnown(raw: string | null, map: SiteHostMap): string | null {
  if (!raw) return null;
  for (const h of map.byHost.keys()) {
    if (siteForHost(raw, map) && siteForHost(h, map) && sameHost(raw, h)) return h;
  }
  return null;
}

function sameHost(raw: string, known: string): boolean {
  // siteForHost normalises (case, port, trailing dot); compare through a
  // one-entry map so the rule stays the one in lib/sites.ts.
  const one: SiteHostMap = { hosts: {}, byHost: new Map([[known, "reception"]]) };
  return siteForHost(raw, one) !== null;
}

/**
 * The relayed client IP: `x-tamara-client-ip`, ONLY when the relay pair is
 * valid; null otherwise (a forged header without the secret is ignored). The
 * caller (lib/rate-limit.ts clientIp) then uses today's source.
 */
export function relayedClientIp(headers: HeaderBag, env: SiteEnv = process.env): string | null {
  if (!siteHostMap(env)) return null;
  if (relayState(headers, env) !== "valid") return null;
  return headers.get(RELAY_CLIENT_IP)?.trim() || null;
}
