// SITE2: the ONE place an e-mail is turned into an account.
//
// Accounts are per site (users.site, lib/sites.ts): the same e-mail may later
// hold one account on each site, so every e-mail → account lookup is
// (site, email). It matches lower(email) within the site, which is exactly
// the users_site_email_unique index (site, lower(email)) added by SITE1.
//
// currentSite() is the site of the current request (SITE3, lib/site-resolve.ts
// resolveSite: the relay pair when its secret matches, else the real Host;
// "reception" when SITE_HOSTS is unset / the host unknown, which is the column
// default of every existing row, so behaviour is unchanged until SITE_HOSTS
// is set).
//
// A source guard (scripts/tests/account-lookup.test.ts) keeps every
// `eq(users.email` / `ilike(users.email` in this file.

import { and, eq, sql, type SQL } from "drizzle-orm";
import { headers } from "next/headers";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { noteRelayRefused, RelayClaimRefusedError } from "@/lib/relay-refusal";
import { relayClaimInvalid, resolveSite, type HeaderBag } from "@/lib/site-resolve";
import { isSite, type Site } from "@/lib/sites";
import { notTryAccount } from "@/lib/voice-try/predicate";

/**
 * The site of the current request (lib/site-resolve.ts resolveSite).
 * Throws RelayClaimRefusedError on a refused relay claim (SITE_PROXY_SECRET
 * set, wrong / missing relay secret): such a request has NO site, never
 * "reception". Page routes never get here (proxy.ts answers 421 first); API
 * routes are outside the proxy, so every e-mail lookup, session read,
 * sign-in, sign-up and reset fails closed here (lib/relay-refusal.ts).
 */
export async function currentSite(): Promise<Site> {
  let h: Awaited<ReturnType<typeof headers>>;
  try {
    h = await headers();
  } catch {
    // Outside a request (a script, a cron run in-process): there is no host,
    // so it is reception, what every such caller got before SITE3.
    return "reception";
  }
  return siteOfHeaders(h);
}

/** currentSite() over given headers: the resolved site, or RelayClaimRefusedError. */
export function siteOfHeaders(h: HeaderBag): Site {
  if (relayClaimInvalid(h)) {
    void noteRelayRefused();
    throw new RelayClaimRefusedError();
  }
  return resolveSite(h).site;
}

/**
 * The WHERE predicate of an e-mail lookup within one site (index
 * users_site_email_unique). Never the vox try account (#669,
 * lib/voice-try/account.ts): it is not an account anyone signs in to, resets
 * or verifies, so every e-mail lookup reads it as unknown.
 */
export function siteEmailMatch(site: Site, email: string): SQL {
  return and(eq(users.site, site), sql`lower(${users.email}) = ${email.toLowerCase()}`, notTryAccount(users.id)) as SQL;
}

/**
 * The WHERE predicate of an id read that must stay within one site (the jwt
 * callback's per-request read): an account of another site matches nothing.
 */
export function userIdOnSite(site: Site, userId: string): SQL {
  // Never the vox try account (#669): no session of it can ever be valid.
  return and(eq(users.id, userId), eq(users.site, site), notTryAccount(users.id)) as SQL;
}

/** The account holding `email` on `site`, or null. Never matches another site's account. */
export async function findUserBySiteEmail(site: Site, email: string): Promise<typeof users.$inferSelect | null> {
  const [u] = await db.select().from(users).where(siteEmailMatch(site, email)).limit(1);
  return u ?? null;
}

/** At most this many characters of an admin search are used. */
export const ADMIN_SEARCH_MAX = 200;

/**
 * SITE8: the admin console's account search, the ONE e-mail match that is
 * deliberately NOT scoped to a site. The same e-mail may hold one account per
 * site, so the admin sees EVERY match, each row labelled with its site (the
 * caller adds the optional site filter itself). A case-insensitive substring
 * of the e-mail or of the display name; LIKE wildcards typed in `q` are
 * literal. Never used to sign anyone in.
 */
export function adminAccountSearch(q: string): SQL {
  const needle = q.trim().slice(0, ADMIN_SEARCH_MAX).replace(/[\\%_]/g, (c) => `\\${c}`);
  const pattern = `%${needle}%`;
  return sql`(${users.email} ilike ${pattern} or ${users.displayName} ilike ${pattern})`;
}

/**
 * The optional `site` of the INTERNAL_SECRET ops routes: absent → "reception"
 * (what they always targeted), a known site → that site, anything else → null
 * (the route answers 400).
 */
export function internalSiteParam(raw: unknown): Site | null {
  if (raw === undefined || raw === null || raw === "") return "reception";
  return isSite(raw) ? raw : null;
}
