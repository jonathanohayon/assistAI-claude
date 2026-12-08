import type { Metadata } from "next";

import type { VoxPath } from "@/components/vox/routes";
import type { VoxLegalPage } from "@/content/vox-legal";
import { siteIndexable } from "@/lib/site-indexable";

type Env = Record<string, string | undefined>;

const NOINDEX = { index: false, follow: false } as const;

/**
 * THE list of the vox pages that are public in every locale (keys of
 * components/vox/routes.ts VOX_PATHS). A page is public only by naming its
 * key in voxPublicPageMetadata, and the sitemap (app/vox-site/sitemap-source.ts)
 * lists exactly these; scripts/tests/vox-sitemap.test.ts checks each key
 * against the page file that uses it. The three legal pages
 * (content/vox-legal.ts VOX_LEGAL_PAGES) are public per locale, only once
 * their text exists (legal-page.tsx voxLegalMetadata).
 */
export const VOX_PUBLIC_PAGES = ["home", "how", "pricing", "help", "start"] as const satisfies readonly VoxPath[];
export type VoxPublicPage = (typeof VOX_PUBLIC_PAGES)[number];

/** The vox tree's robots rule when nothing else says (the root layout): noindex. */
export const VOX_NOINDEX: Metadata = { robots: NOINDEX };

/** An account / auth page's metadata: its own title and description, noindex ALWAYS. */
export function voxPageMetadata(title: string, description: string): Metadata {
  return { title, description, robots: NOINDEX };
}

/**
 * Task G: a PUBLIC page's metadata (landing, fonctionnement, tarifs, aide,
 * a legal page with its text), named by its key (`page`: the list above or
 * a legal page): indexable only when SITE_INDEXABLE names vox
 * (lib/site-indexable.ts, its own switch, NOT SITES_LIVE), overriding the
 * layout's noindex; noindex otherwise. Read on the server only. No
 * metadataBase; the canonical + hreflang alternates are added by the page
 * (indexed-metadata.ts withVoxAlternates, from the sitemap's own entries).
 */
export function voxPublicPageMetadata(page: VoxPublicPage | VoxLegalPage, title: string, description: string, env: Env = process.env): Metadata {
  void page;
  return siteIndexable("vox", env) ? { title, description, robots: { index: true, follow: true } } : voxPageMetadata(title, description);
}
