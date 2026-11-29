// SITE2: the ONE place an e-mail is turned into an account.
//
// Accounts are per site (users.site, lib/sites.ts): the same e-mail may later
// hold one account on each site, so every e-mail → account lookup is
// (site, email). It matches lower(email) within the site, which is exactly
// the users_site_email_unique index (site, lower(email)) added by SITE1.
//
// currentSite() is a placeholder that always answers "reception" until SITE3
// resolves the site from the request host (resolveSite). It is the single
// line SITE3 changes; until then every lookup is on 'reception', which is the
// column default of every existing row, so behaviour is unchanged.
//
// A source guard (scripts/tests/account-lookup.test.ts) keeps every
// `eq(users.email` / `ilike(users.email` in this file.

import { and, eq, sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isSite, type Site } from "@/lib/sites";

/** The site of the current request. SITE2 placeholder: always "reception". */
export async function currentSite(): Promise<Site> {
  return "reception";
}

/** The WHERE predicate of an e-mail lookup within one site (index users_site_email_unique). */
export function siteEmailMatch(site: Site, email: string): SQL {
  return and(eq(users.site, site), sql`lower(${users.email}) = ${email.toLowerCase()}`) as SQL;
}

/**
 * The WHERE predicate of an id read that must stay within one site (the jwt
 * callback's per-request read): an account of another site matches nothing.
 */
export function userIdOnSite(site: Site, userId: string): SQL {
  return and(eq(users.id, userId), eq(users.site, site)) as SQL;
}

/** The account holding `email` on `site`, or null. Never matches another site's account. */
export async function findUserBySiteEmail(site: Site, email: string): Promise<typeof users.$inferSelect | null> {
  const [u] = await db.select().from(users).where(siteEmailMatch(site, email)).limit(1);
  return u ?? null;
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
