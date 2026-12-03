// Public paths of the leads site, as the visitor will see them once the
// proxy rewrites the leads host's /<locale>/... to /leads-site/<locale>/...
// (not built yet: see app/leads-site/[locale]/guard.ts). One map.
import type { LeadsLocale } from "./locales";

export const LEADS_PATHS = {
  home: "",
  login: "/connexion",
} as const;

export type LeadsPath = keyof typeof LEADS_PATHS;

export function leadsHref(locale: LeadsLocale, path: LeadsPath): string {
  return `/${locale}${LEADS_PATHS[path]}`;
}
