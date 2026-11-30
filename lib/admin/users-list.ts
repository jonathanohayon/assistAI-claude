// SITE8: the admin console's users list, filtered on the server.
//
// One admin console (on aitamara.com) lists the accounts of EVERY site, each
// row with its site (users.site). Query string of /admin:
//   ?site=reception|vox|leads  only that site's accounts (anything else = every site);
//   ?q=<text>                  a case-insensitive substring of the e-mail or the
//                              display name, on EVERY site (lib/auth/account-lookup.ts
//                              adminAccountSearch): the same e-mail on two sites
//                              returns both rows;
//   ?tile=users                opens the users panel (set by the filter form).
// Both filters combine (AND). There is no pagination in the list today.

import { and, eq, type SQL } from "drizzle-orm";

import { adminAccountSearch, ADMIN_SEARCH_MAX } from "@/lib/auth/account-lookup";
import { users } from "@/lib/db/schema";
import { isSite, type Site } from "@/lib/sites";

export type AdminUsersQuery = {
  /** Only this site's accounts; null = every site. */
  site: Site | null;
  /** The search text, trimmed (empty = no search). */
  q: string;
};

type RawParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? "") : (v ?? ""));

/** The list's filters from the page's searchParams; an unknown site reads as "every site". */
export function parseAdminUsersQuery(params: RawParams): AdminUsersQuery {
  const rawSite = first(params.site).trim().toLowerCase();
  return {
    site: isSite(rawSite) ? rawSite : null,
    q: first(params.q).trim().slice(0, ADMIN_SEARCH_MAX),
  };
}

/** True when a filter is set (the page then opens the users panel). */
export function adminUsersFiltered(q: AdminUsersQuery): boolean {
  return q.site !== null || q.q !== "";
}

/** The WHERE of the list (undefined = every account). */
export function adminUsersWhere(q: AdminUsersQuery): SQL | undefined {
  const parts: SQL[] = [];
  if (q.site) parts.push(eq(users.site, q.site));
  if (q.q) parts.push(adminAccountSearch(q.q));
  if (parts.length === 0) return undefined;
  return parts.length === 1 ? parts[0] : (and(...parts) as SQL);
}
