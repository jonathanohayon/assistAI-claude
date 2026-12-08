// The vox site's sitemap entries (served at vox /sitemap.xml: proxy.ts
// rewrites it to app/vox-site/sitemap.ts) and its robots.txt body (vox
// /robots.txt → app/vox-site/robots.txt/route.ts), on ONE origin
// (voxSiteOrigin). The sitemap is built from the SAME list and the
// SAME verdict as the pages' metadata, never a second list:
//   - the pages: [locale]/page-metadata.ts VOX_PUBLIC_PAGES, plus the legal
//     pages (content/vox-legal.ts VOX_LEGAL_PAGES);
//   - a page × locale is listed only when its own metadata says
//     index: true (voxPublicPageMetadata / voxLegalMetadata), so a noindex
//     page (SITE_INDEXABLE not naming vox, a legal placeholder) never is;
//   - the locales: components/vox/locales.ts VOX_LOCALES;
//   - the URL: the vox canonical origin (lib/sites.ts siteOrigin: the first
//     SITE_HOSTS host of vox) + components/vox/routes.ts voxHref.
// No vox origin (SITE_HOSTS unset / no vox host) or a request not resolved
// to vox → no entry.
// The pages' canonical + hreflang alternates (voxPageAlternates) are read
// from the SAME entries (voxIndexedPages): a page's canonical is its own
// sitemap URL, its alternates the sitemap URLs of its locales. The sitemap
// itself carries only <loc>s (the hreflang lives in each page's <head>).
import type { Metadata, MetadataRoute } from "next";

import { VOX_DEFAULT_LOCALE, VOX_LOCALES, type VoxLocale } from "@/components/vox/locales";
import { voxHref } from "@/components/vox/routes";
import { VOX_LEGAL, VOX_LEGAL_PAGES, type VoxLegalContent, type VoxLegalPage } from "@/content/vox-legal";
import { siteHostMap } from "@/lib/site-resolve";
import { VOX_SITEMAP_FILE } from "@/lib/vox-metadata-files";
import { siteOrigin, type Site } from "@/lib/sites";

import { voxLegalMetadata } from "./[locale]/legal-page";
import { VOX_PUBLIC_PAGES, voxPublicPageMetadata, type VoxPublicPage } from "./[locale]/page-metadata";

type Env = Record<string, string | undefined>;

/** A vox page key the sitemap can list: a public page or a legal page. */
export type VoxIndexablePage = VoxPublicPage | VoxLegalPage;

type IndexedPage = { page: VoxIndexablePage; locale: VoxLocale; url: string };

/** True when a metadata `robots` says index: true. */
export function indexed(robots: unknown): boolean {
  return typeof robots === "object" && robots !== null && (robots as { index?: unknown }).index === true;
}

/** The vox canonical origin ("https://<first vox host>"), or null: the one base of the sitemap URLs and of robots.txt's Sitemap line. */
export function voxSiteOrigin(env: Env = process.env): string | null {
  return siteOrigin("vox", siteHostMap(env));
}

/**
 * The vox robots.txt body for a request resolved to `site`, or null (not
 * vox: the route answers 404). Allow all; the Sitemap line points at the
 * sitemap on the same origin, omitted while there is no vox origin.
 */
export function voxRobotsTxt(site: Site, env: Env = process.env): string | null {
  if (site !== "vox") return null;
  const origin = voxSiteOrigin(env);
  return ["User-agent: *", "Allow: /", ...(origin ? [`Sitemap: ${origin}${VOX_SITEMAP_FILE}`] : [])].join("\n") + "\n";
}

/**
 * Every page × locale the vox sitemap lists, with its URL: those whose own
 * metadata says index: true, on the vox origin. The ONE source of the
 * sitemap entries and of the pages' canonical / alternates.
 */
function voxIndexedPages(site: Site, env: Env, content: VoxLegalContent): IndexedPage[] {
  if (site !== "vox") return [];
  const origin = voxSiteOrigin(env);
  if (!origin) return [];
  const out: IndexedPage[] = [];
  for (const locale of VOX_LOCALES) {
    for (const page of VOX_PUBLIC_PAGES) {
      if (indexed(voxPublicPageMetadata(page, "", "", env).robots)) out.push({ page, locale, url: `${origin}${voxHref(locale, page)}` });
    }
    for (const page of VOX_LEGAL_PAGES) {
      if (indexed(voxLegalMetadata(page, locale, content, env).robots)) out.push({ page, locale, url: `${origin}${voxHref(locale, page)}` });
    }
  }
  return out;
}

/** The sitemap of the vox site for a request resolved to `site`. Pure over its arguments. */
export function voxSitemapEntries(site: Site, env: Env = process.env, content: VoxLegalContent = VOX_LEGAL): MetadataRoute.Sitemap {
  return voxIndexedPages(site, env, content).map(({ url }) => ({ url }));
}

/**
 * A vox page's canonical + hreflang alternates in `locale`, read from the
 * sitemap's own entries; null when the sitemap does not list this
 * page × locale (noindex, no vox origin, a legal page without its text):
 *   - canonical: its sitemap URL;
 *   - languages: the page's sitemap URL in every locale the sitemap lists it
 *     in (itself included: an hreflang set references itself), plus
 *     x-default = its VOX_DEFAULT_LOCALE version (where proxy.ts sends a
 *     locale-less visitor), only when that version is listed.
 */
export function voxPageAlternates(page: VoxIndexablePage, locale: VoxLocale, env: Env = process.env, content: VoxLegalContent = VOX_LEGAL): Metadata["alternates"] | null {
  const versions = voxIndexedPages("vox", env, content).filter((e) => e.page === page);
  const self = versions.find((e) => e.locale === locale);
  if (!self) return null;
  const languages: Record<string, string> = Object.fromEntries(versions.map((e) => [e.locale, e.url]));
  const fallback = versions.find((e) => e.locale === VOX_DEFAULT_LOCALE);
  if (fallback) languages["x-default"] = fallback.url;
  return { canonical: self.url, languages };
}
