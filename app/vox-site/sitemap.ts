// The vox site's /sitemap.xml. Reached only through proxy.ts (a vox-host
// /sitemap.xml is rewritten to /vox-site/sitemap.xml; a direct /vox-site
// request answers 404 there). Reception has no sitemap: this file is not at
// the app root on purpose. Entries: ./sitemap-source.ts.
import type { MetadataRoute } from "next";

import { currentSite } from "@/lib/site-from-headers";

import { voxSitemapEntries } from "./sitemap-source";

// Per request: the site header and SITE_INDEXABLE / SITE_HOSTS are read at
// request time (headers() makes the route dynamic), never frozen at build.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return voxSitemapEntries(await currentSite());
}
