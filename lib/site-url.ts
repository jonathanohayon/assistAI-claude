// SITE4: the ONE place an absolute link to the app is built.
//
// Every e-mail link, every payment return URL and every other absolute URL
// that points a customer back at the app is built from the ACCOUNT's site
// (users.site), never from the request host: crons and e-mails run outside a
// request. Callers pass the site explicitly from the user row (accountSite).
//
// SITE_HOSTS unset / invalid → today's base, byte-identical:
//   - siteBaseUrl: the production domain constant the e-mails always used;
//   - siteAppUrl:  the raw APP_URL env value (possibly undefined), exactly as
//                  the payment routes and the owner digest read it before.
// SITE_HOSTS active → the site's canonical origin (lib/sites.ts siteOrigin,
// "https://<first host>"). A site absent from an active SITE_HOSTS falls back
// to today's base as well (an account cannot exist on a site that is not
// served).
//
// A source guard (scripts/tests/site4-links-guard.test.ts) keeps every
// "aitamara.com" literal and every direct APP_URL read in this file (an
// allow-list with reasons covers the legitimate exceptions).

import { siteHostMap, type SiteEnv } from "@/lib/site-resolve";
import { isSite, siteOrigin, type Site } from "@/lib/sites";

/** The production domain every e-mail link used before SITE4 (reception's). */
export const RECEPTION_PUBLIC_ORIGIN = "https://aitamara.com";

type UrlEnv = SiteEnv & { APP_URL?: string };

/** The account's site from a users.site value; anything unknown → "reception" (the column default). */
export function accountSite(raw: string | null | undefined): Site {
  return isSite(raw) ? raw : "reception";
}

/** The site's origin when SITE_HOSTS is active and lists it, else null. */
function activeOrigin(site: Site, env: UrlEnv): string | null {
  return siteOrigin(site, siteHostMap(env));
}

/** The host of the site's configured origin ("app.example.com"), or null when none is: never another site's. */
export function siteHost(site: Site, env: UrlEnv = process.env): string | null {
  return activeOrigin(site, env)?.slice("https://".length) ?? null;
}

/**
 * The public origin of the account's site, for e-mail links
 * ("https://aitamara.com" with SITE_HOSTS unset, byte-identical to today).
 */
export function siteBaseUrl(site: Site, env: UrlEnv = process.env): string {
  return activeOrigin(site, env) ?? RECEPTION_PUBLIC_ORIGIN;
}

/**
 * The app URL of the account's site, for the places that read APP_URL
 * (payment return URLs, the owner digest, the renewal reminder): with
 * SITE_HOSTS unset it is the RAW env value (undefined when unset), so each
 * caller keeps its own post-processing and stays byte-identical.
 */
export function siteAppUrl(site: Site, env: UrlEnv = process.env): string | undefined {
  return activeOrigin(site, env) ?? env.APP_URL;
}
