// Task G: which sites search engines may index. Pure, no imports beyond
// lib/sites.ts, no env read unless the caller omits `env`. SERVER ONLY in
// use: the vox pages read it in generateMetadata, never in the browser.
//
// SITE_INDEXABLE (a comma list of site ids, e.g. "vox"; unset = none): its
// OWN switch, deliberately NOT SITES_LIVE (VP): a site can be live and still
// noindex. A site it names may have its PUBLIC pages indexed; each caller
// decides which pages are public (vox: app/vox-site/[locale]/page-metadata.ts).
// Account, auth, error and 404 pages stay noindex whatever it says.
// Unset, empty or junk → no site is indexable (fail closed).

import { isSite, type Site } from "./sites";

type Env = Record<string, string | undefined>;

/** SITE_INDEXABLE parsed: the site ids it names (case and blanks ignored, garbage dropped). */
export function sitesIndexable(raw: string | undefined): ReadonlySet<Site> {
  const out = new Set<Site>();
  for (const id of (raw ?? "").split(",")) {
    const v = id.trim().toLowerCase();
    if (isSite(v)) out.add(v);
  }
  return out;
}

/** Whether `site`'s public pages may be indexed (SITE_INDEXABLE names it). */
export function siteIndexable(site: Site, env: Env = process.env): boolean {
  return sitesIndexable(env.SITE_INDEXABLE).has(site);
}
