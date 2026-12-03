// The leads site's locales: the three of today's site (fr, he, en), Hebrew
// right-to-left. One list, so a launch decision changes one line.
export const LEADS_LOCALES = ["fr", "he", "en"] as const;
export type LeadsLocale = (typeof LEADS_LOCALES)[number];

export function isLeadsLocale(v: string): v is LeadsLocale {
  return (LEADS_LOCALES as readonly string[]).includes(v);
}

/** Text direction of a leads locale. */
export function leadsDir(locale: LeadsLocale): "ltr" | "rtl" {
  return locale === "he" ? "rtl" : "ltr";
}
