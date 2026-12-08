// A PUBLIC vox page's metadata with its canonical URL and its hreflang
// alternates (fr / en / x-default), read from the vox sitemap's own entries
// (../sitemap-source.ts voxPageAlternates): one list (VOX_PUBLIC_PAGES + the
// legal pages with their text), one verdict (the page's own robots), one
// origin (voxSiteOrigin). A noindex page gets none. Read on the server only.
// Its own module (not page-metadata.ts / legal-page.tsx): the sitemap source
// imports those two, so they cannot import it back.
import type { Metadata } from "next";

import type { VoxLocale } from "@/components/vox/locales";
import { VOX_LEGAL, type VoxLegalContent, type VoxLegalPage } from "@/content/vox-legal";

import { indexed, voxPageAlternates, type VoxIndexablePage } from "../sitemap-source";
import { requireVox } from "./guard";
import { voxLegalMetadata } from "./legal-page";

type Env = Record<string, string | undefined>;

/**
 * `meta` (the page's own metadata, from voxPublicPageMetadata /
 * voxLegalMetadata) plus `alternates` when it is indexable and the sitemap
 * lists this page × locale; `meta` unchanged otherwise.
 */
export function withVoxAlternates(meta: Metadata, page: VoxIndexablePage, locale: VoxLocale, env: Env = process.env, content: VoxLegalContent = VOX_LEGAL): Metadata {
  if (!indexed(meta.robots)) return meta;
  const alternates = voxPageAlternates(page, locale, env, content);
  return alternates ? { ...meta, alternates } : meta;
}

/** A legal page's generateMetadata (voxLegalMetadata + its alternates). */
export function legalMetadata(page: VoxLegalPage) {
  return async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const locale = await requireVox((await params).locale);
    return withVoxAlternates(voxLegalMetadata(page, locale), page, locale);
  };
}
