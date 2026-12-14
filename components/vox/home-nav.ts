// The home's sections and where the header nav lands from it (VP 14/12).
// The home's ORDER: hero → feature grid → three steps → signal path →
// contract → pricing teaser (the hero has no anchor; the end band follows).
// From the home, the header's « Fonctionnement » lands on the three steps
// (VOX_ANCHORS.how on the same page); from any other page it opens the
// /fonctionnement page. Pure (no React, no env): NavHowLink and the tests
// read it.
import { VOX_ANCHORS } from "./anchors";
import type { VoxLocale } from "./locales";
import { voxHref } from "./routes";

/** The home's anchored sections, top to bottom. */
export const HOME_SECTION_ORDER = [VOX_ANCHORS.features, VOX_ANCHORS.how, VOX_ANCHORS.tech, VOX_ANCHORS.contract, VOX_ANCHORS.pricing] as const;

/**
 * Whether a pathname is the vox home: the browser's /fr (or /fr/), or the
 * rewrite's /vox-site/fr on the server (usePathname may read either: both
 * answer the same, so the server and client renders agree).
 */
export function isVoxHomePath(pathname: string | null | undefined): boolean {
  return typeof pathname === "string" && /^(?:\/vox-site)?\/(?:fr|en)\/?$/.test(pathname);
}

/** The header's « Fonctionnement » link: the home's three steps from the home, the page elsewhere. */
export function voxNavHowHref(locale: VoxLocale, pathname: string | null | undefined): string {
  return isVoxHomePath(pathname) ? `${voxHref(locale, "home")}#${VOX_ANCHORS.how}` : voxHref(locale, "how");
}
