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

import { isSite, type Site } from "./sites";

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

/** Whether this offer has moved off reception (its own site is in SITES_LIVE). */
export function movedOffReception(offer: MovedOffer, env: Env = process.env): boolean {
  return sitesLive(env.SITES_LIVE).has(MOVED_OFFERS[offer]);
}

/** The offers that have moved off reception right now, in MOVED_OFFERS order. */
export function receptionMovedOffers(env: Env = process.env): MovedOffer[] {
  const live = sitesLive(env.SITES_LIVE);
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
