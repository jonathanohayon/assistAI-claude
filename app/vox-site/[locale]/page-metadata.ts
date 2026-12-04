import type { Metadata } from "next";

import { siteIndexable } from "@/lib/site-indexable";

type Env = Record<string, string | undefined>;

const NOINDEX = { index: false, follow: false } as const;

/** The vox tree's robots rule when nothing else says (the root layout): noindex. */
export const VOX_NOINDEX: Metadata = { robots: NOINDEX };

/** An account / auth page's metadata: its own title and description, noindex ALWAYS. */
export function voxPageMetadata(title: string, description: string): Metadata {
  return { title, description, robots: NOINDEX };
}

/**
 * Task G: a PUBLIC page's metadata (landing, fonctionnement, tarifs, aide):
 * indexable only when SITE_INDEXABLE names vox (lib/site-indexable.ts, its
 * own switch, NOT SITES_LIVE), overriding the layout's noindex; noindex
 * otherwise. Read on the server only. No canonical, no metadataBase.
 */
export function voxPublicPageMetadata(title: string, description: string, env: Env = process.env): Metadata {
  return siteIndexable("vox", env) ? { title, description, robots: { index: true, follow: true } } : voxPageMetadata(title, description);
}
