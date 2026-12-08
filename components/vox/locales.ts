// The vox site's locales. FR + EN at launch; Hebrew later (the kit is
// RTL-ready: logical properties only, and voxDir() is the one switch).
export const VOX_LOCALES = ["fr", "en"] as const;
export type VoxLocale = (typeof VOX_LOCALES)[number];

/**
 * The locale a locale-less vox URL lands on (proxy.ts imports it: keep this
 * module import-free, the proxy runs it) and the vox pages' hreflang x-default.
 */
export const VOX_DEFAULT_LOCALE: VoxLocale = "fr";

export function isVoxLocale(v: string): v is VoxLocale {
  return (VOX_LOCALES as readonly string[]).includes(v);
}

/** Text direction of a vox locale. Every vox locale is LTR today. */
export function voxDir(locale: VoxLocale): "ltr" | "rtl" {
  void locale;
  return "ltr";
}
