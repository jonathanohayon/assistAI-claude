// A date as the account pages write it: the page's locale, in the ACCOUNT's
// display zone (F4: the server's loadDisplayTimeZone, passed down; this file
// holds no zone of its own). Import-free (a type only), so the server pages and
// the client editor (a fresh "Dernier test") share it.
import type { VoxLocale } from "./locales";

export function voxDate(iso: string, locale: VoxLocale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(new Date(iso));
}
