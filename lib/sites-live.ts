// SITE10: which sites are OPEN (serve pages and take sign-ups). Pure, no
// imports beyond lib/sites.ts, no env read unless the caller omits `env`.
//
// SITES_LIVE (a comma list of site ids, e.g. "vox,leads"; unset = none):
//   - reception and vox are open whatever it says (today's behaviour: vox
//     serves as soon as SITE_HOSTS lists it; SITES_LIVE only moves
//     reception's /connect page, proxy.ts);
//   - leads is open ONLY when SITES_LIVE names it. Absent → the leads host
//     answers 404 on every page (proxy.ts), no account is ever created on
//     leads (lib/auth/provision-tenant.ts refuses it), and the leads
//     campaigns access (lib/campaigns/plan-gate.ts) stays closed.
// The leads launch is adding "leads" to SITES_LIVE: a separate decision.

import { isSite, parseSiteHosts, siteOrigin, type Site } from "./sites";

type Env = Record<string, string | undefined>;

/** SITES_LIVE parsed: the site ids it names (case and blanks ignored, garbage dropped). */
export function sitesLive(raw: string | undefined = process.env.SITES_LIVE): ReadonlySet<Site> {
  const live = new Set<Site>();
  for (const id of (raw ?? "").split(",")) {
    const v = id.trim().toLowerCase();
    if (isSite(v)) live.add(v);
  }
  return live;
}

/** Whether `site` serves pages and takes sign-ups (leads: only once SITES_LIVE names it). */
export function siteOpen(site: Site, env: Env = process.env): boolean {
  if (site !== "leads") return true;
  return sitesLive(env.SITES_LIVE).has("leads");
}

/** The error a sign-up on a closed site throws (never reached through a page: the proxy 404s first). */
export class SiteClosedError extends Error {
  constructor(public readonly site: Site) {
    super(`sign-up refused: site ${site} is not open (SITES_LIVE)`);
    this.name = "SiteClosedError";
  }
}

// ─── SITE11: what moves OFF reception (aitamara.com) ─────────────────────
// Each sister site takes its own family from reception, independently, the
// moment SITES_LIVE names it (the SAME switch as above, read through
// sitesLive: no second env var):
//   vox in SITES_LIVE   → "connect" moves off reception;
//   leads in SITES_LIVE → "sales" moves off reception.
// What "moves" means is decided by each caller (all of them listed in
// scripts/tests/site11-reception-cleanup.test.ts's source guard):
//   - lib/site-offers.ts siteAllows: a reception account is no longer GIVEN
//     the offer (409 wrong_site on every grant path);
//   - proxy.ts: reception's /connect and /sales landings 308 to the site;
//   - lib/dashboard-nav.ts navBlocks: the tile goes unless the account
//     already OWNS the entry;
//   - creating a NEW connector / campaign on a reception account is refused
//     (409 wrong_site), the legacy account-level agent card and its routes
//     are no longer offered. Nothing is deleted, disabled or rerouted: the
//     call path (session-config) and the campaign dispatcher never ask.
// SITES_LIVE unset (or naming neither vox nor leads) → nothing moves.

/** The reception offers that move, and the site each one moves to. */
export const MOVED_OFFERS = Object.freeze({ connect: "vox", sales: "leads" } as const);
export type MovedOffer = keyof typeof MOVED_OFFERS;

export function isMovedOffer(v: unknown): v is MovedOffer {
  return v === "connect" || v === "sales";
}

// TEST-ONLY seam: forces the SITE11 narrowing OFF (SITES_LIVE then still
// opens leads for SITE10, it just moves nothing off reception), so the
// regression suite can compare "narrowing on" against "narrowing off" on the
// SAME tree. It is NOT an env var: nothing outside scripts/tests may
// reference it (a source guard), setting it THROWS when NODE_ENV is
// "production", and the reader ignores it in production (next build inlines
// NODE_ENV, so that branch is dead code there): it fails closed both ways.
let narrowingForcedOff = false;

/** TEST-ONLY (scripts/tests): force the SITE11 narrowing off / back on. Throws in production. */
export function __forceReceptionNarrowingOffForTests(off: boolean): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("__forceReceptionNarrowingOffForTests is test-only and refused in production");
  }
  narrowingForcedOff = off;
}

const silent = () => {};

/**
 * THE single reader of the SITE11 narrowing: the sites whose offers move off
 * reception = named in SITES_LIVE AND present in SITE_HOSTS (VP rule: a site
 * live but absent from SITE_HOSTS has no host to 308 to, so it is treated as
 * NOT live: reception is never narrowed without the redirect;
 * halfConfiguredSites reports it, lib/sites-live-alert.ts alerts once a day).
 */
function movingSites(env: Env): ReadonlySet<Site> {
  if (narrowingForcedOff && process.env.NODE_ENV !== "production") return new Set();
  const map = parseSiteHosts(env.SITE_HOSTS, silent);
  const out = new Set<Site>();
  // `?? ""`: an explicit env without SITES_LIVE must not fall back to process.env.
  for (const s of sitesLive(env.SITES_LIVE ?? "")) if (map?.hosts[s]?.length) out.add(s);
  return out;
}

/** The sister sites named in SITES_LIVE but absent from SITE_HOSTS (so NOT moved off reception). */
export function halfConfiguredSites(env: Env = process.env): Site[] {
  const map = parseSiteHosts(env.SITE_HOSTS, silent);
  return [...sitesLive(env.SITES_LIVE ?? "")].filter((s) => s !== "reception" && !map?.hosts[s]?.length);
}

/** Whether this offer has moved off reception (its own site is in SITES_LIVE). */
export function movedOffReception(offer: MovedOffer, env: Env = process.env): boolean {
  return movingSites(env).has(MOVED_OFFERS[offer]);
}

/** The offers that have moved off reception right now, in MOVED_OFFERS order. */
export function receptionMovedOffers(env: Env = process.env): MovedOffer[] {
  const live = movingSites(env);
  return (Object.keys(MOVED_OFFERS) as MovedOffer[]).filter((o) => live.has(MOVED_OFFERS[o]));
}

/**
 * Whether an account of this users.site lost this offer to its sister site:
 * a reception account (an unknown / missing site reads as reception, the
 * column default) while the offer has moved. Leads / vox accounts: never.
 */
export function movedOffAccountSite(rawSite: string | null | undefined, offer: MovedOffer, env: Env = process.env): boolean {
  const site = isSite(rawSite) ? rawSite : "reception";
  return site === "reception" && movedOffReception(offer, env);
}

/**
 * Whether a NEW connector (offer "connect") / campaign (offer "sales") may
 * NOT be created on this account: a reception account, not an admin one
 * (an admin's own account keeps every product, as its menu does), whose
 * offer has moved. Existing rows are never touched by this.
 */
export function newResourceRefused(
  account: { site: string | null | undefined; role: string | null | undefined },
  offer: MovedOffer,
  env: Env = process.env,
): boolean {
  return account.role !== "admin" && movedOffAccountSite(account.site, offer, env);
}

/**
 * SITE11 (VP): a reception sign-up through a door whose site is live goes to
 * THAT site's sign-up, never creates an account on reception. The URL of that
 * sign-up for this door, or null (reception door, or its site not moved):
 *   /<locale>/signup<search> on the site's first host (vox has no Hebrew:
 *   he → fr, as the /connect move), /signup<search> when no locale is known.
 */
export function movedDoorSignupUrl(
  door: string | null | undefined,
  locale: string | null | undefined,
  search: string,
  env: Env = process.env,
): string | null {
  if (!isMovedOffer(door) || !movedOffReception(door, env)) return null;
  const site = MOVED_OFFERS[door];
  const origin = siteOrigin(site, parseSiteHosts(env.SITE_HOSTS, silent));
  if (!origin) return null;
  let l = locale && ["fr", "he", "en"].includes(locale) ? locale : null;
  if (l === "he" && site === "vox") l = "fr";
  return `${origin}${l ? `/${l}` : ""}/signup${search}`;
}

/**
 * Where a moved offer now lives: its site's origin once the offer has moved
 * off reception (movedOffReception), else null. The connect preview asks it
 * only for an account the offer moved off (lib/product-gates.ts movedEntries):
 * that page then says "Cette fonction est maintenant sur Vox Tamara" with a
 * link here; null = it says only that the function is coming, no link.
 */
export function movedOfferOrigin(offer: MovedOffer, env: Env = process.env): string | null {
  if (!movedOffReception(offer, env)) return null;
  return siteOrigin(MOVED_OFFERS[offer], parseSiteHosts(env.SITE_HOSTS, silent));
}
