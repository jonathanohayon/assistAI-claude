// SITE1: the three sites served by the one deployment, and the host map.
//
// A site is a separate product front with its own accounts (users.site):
// reception = aitamara.com, leads = leads.aitamara.com, vox = vox.aitamara.com.
// The host map comes from env SITE_HOSTS, e.g.
//   reception=aitamara.com,www.aitamara.com;leads=leads.aitamara.com;vox=vox.aitamara.com
// (`;` between sites, `,` between the hosts of one site, the first host of a
// site is its canonical origin).
//
// Pure: no imports, no env read here (callers pass process.env.SITE_HOSTS).
// UNSET or INVALID → parseSiteHosts returns null and every function below
// returns null, so callers keep today's behaviour. SITE1 is inert: nothing
// calls these yet.

export const SITES = ["reception", "leads", "vox"] as const;
export type Site = (typeof SITES)[number];

export function isSite(v: unknown): v is Site {
  return typeof v === "string" && (SITES as readonly string[]).includes(v);
}

export type SiteHostMap = {
  /** Hosts per site, in env order (the first one is the canonical origin). */
  readonly hosts: Readonly<Partial<Record<Site, readonly string[]>>>;
  /** Every configured host (lowercase, no port) → its site. */
  readonly byHost: ReadonlyMap<string, Site>;
};

// A bare DNS host name: labels of letters, digits and hyphens, no scheme,
// no port, no path, no wildcard.
const HOST_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/;

/**
 * Parses SITE_HOSTS strictly. Returns null when unset/blank (silently) or
 * invalid (with ONE console error naming the reason, never the raw value
 * beyond the offending token): an unknown site, a site listed twice, a site
 * with no host, a malformed host (scheme, port, path), or a host listed twice
 * (within one site or across sites).
 */
export function parseSiteHosts(
  raw: string | undefined | null,
  logError: (msg: string) => void = (m) => console.error(m),
): SiteHostMap | null {
  if (raw == null || raw.trim() === "") return null;
  const invalid = (why: string): null => {
    logError(`[sites] SITE_HOSTS invalid (${why}): treated as unset`);
    return null;
  };
  const hosts: Partial<Record<Site, string[]>> = {};
  const byHost = new Map<string, Site>();
  // A trailing ";" is tolerated; any other empty segment is not.
  const segments = raw.trim().replace(/;$/, "").split(";");
  for (const segment of segments) {
    const eq = segment.indexOf("=");
    if (eq < 0) return invalid(`no "=" in "${segment.trim()}"`);
    const site = segment.slice(0, eq).trim().toLowerCase();
    if (!isSite(site)) return invalid(`unknown site "${site}"`);
    if (hosts[site]) return invalid(`site "${site}" listed twice`);
    const list = segment
      .slice(eq + 1)
      .split(",")
      .map((h) => h.trim().toLowerCase());
    if (list.length === 1 && list[0] === "") return invalid(`site "${site}" has no host`);
    for (const h of list) {
      if (!HOST_RE.test(h)) return invalid(`bad host "${h}" for site "${site}"`);
      if (byHost.has(h)) return invalid(`host "${h}" listed twice`);
      byHost.set(h, site);
    }
    hosts[site] = list;
  }
  return { hosts, byHost };
}

/** "Example.COM:8080" → "example.com"; "[::1]:3000" → "[::1]"; trailing dot dropped. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    h = end >= 0 ? h.slice(0, end + 1) : h;
  } else {
    const colon = h.indexOf(":");
    if (colon >= 0) h = h.slice(0, colon);
  }
  return h.endsWith(".") ? h.slice(0, -1) : h;
}

/** The site a request host belongs to, or null (map unset, or host unknown). */
export function siteForHost(host: string | null | undefined, map: SiteHostMap | null): Site | null {
  if (!map || !host) return null;
  return map.byHost.get(normalizeHost(host)) ?? null;
}

/** "https://<the site's first host>", or null (map unset, or site not configured). */
export function siteOrigin(site: Site, map: SiteHostMap | null): string | null {
  const first = map?.hosts[site]?.[0];
  return first ? `https://${first}` : null;
}
