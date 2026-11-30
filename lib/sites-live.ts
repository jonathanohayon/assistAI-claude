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
