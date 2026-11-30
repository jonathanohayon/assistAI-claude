// SITE8: the name of each site as the admin console shows it (the site badge,
// the users list's column and filter). One key per site, in each locale:
// messages/*.json SiteLabels.<site>. The brand "Tamara" is Latin in every
// locale, Hebrew included ("Vox Tamara", never a Hebrew transliteration).

import en from "@/messages/en.json";
import fr from "@/messages/fr.json";
import he from "@/messages/he.json";
import { SITES, type Site } from "@/lib/sites";

export type SiteLabelLocale = "fr" | "en" | "he";

const BY_LOCALE: Readonly<Record<SiteLabelLocale, Readonly<Record<Site, string>>>> = {
  fr: fr.SiteLabels,
  en: en.SiteLabels,
  he: he.SiteLabels,
};

/** The label of `site` in `locale` (the admin console is French). */
export function siteLabel(site: Site, locale: SiteLabelLocale = "fr"): string {
  return BY_LOCALE[locale][site];
}

/** Every site's label in `locale`, in SITES order (for a filter's options). */
export function siteLabels(locale: SiteLabelLocale = "fr"): Record<Site, string> {
  return Object.fromEntries(SITES.map((s) => [s, siteLabel(s, locale)])) as Record<Site, string>;
}
