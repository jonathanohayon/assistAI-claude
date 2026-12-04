// A date as the account pages write it: the page's locale and the SITE's zone
// (Europe/Paris), never the machine's. Import-free (a type only), so the
// server pages and the client editor (a fresh "Dernier test") share it.
import type { VoxLocale } from "./locales";

export function voxDate(iso: string, locale: VoxLocale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Paris",
  }).format(new Date(iso));
}
