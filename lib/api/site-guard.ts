// Site-only routes: a refusal for an account whose site the route is not for
// (receptionOnlyRefusal: reception-only; siteOnlyRefusal: an explicit list of
// sites, e.g. the campaigns routes are reception + leads, the connectors
// routes reception + vox).
//
// Each site has its own accounts (users.site), and proxy.ts does not route
// /api, so a session of any site could call any dashboard route directly.
// Each site-only route calls one of these right after its scope is resolved,
// before anything is read from the body, written, sent, dialled, crawled or
// rendered (and before any other gate, so the refusal is one neutral 404).
//
// Rule (one rule for all of them):
//   - an ADMIN session is never refused: its own account, or any account it
//     acts for with ?asUserId=, whatever that account's site;
//   - a tenant session whose TARGET account's users.site is not one the route
//     is for → 404, empty body, cache-control: no-store (the same answer as a
//     sign-in route on a site that has none, lib/auth/site-auth.ts);
//   - a missing / unknown site reads as reception (the column default; the
//     column is NOT NULL and every sign-up path writes it explicitly);
//   - a missing target row → null: the route answers as it does today.
// The list of routes, and the classification of every other write route,
// is lib/api/site-route-table.ts (guarded by scripts/tests/site-route-table.test.ts).

import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isSite, type Site } from "@/lib/sites";

/** The neutral 404 a refused account gets (no body, never cached). */
export function siteNotFound(): NextResponse {
  return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
}

/**
 * Pure decision: whether a route open to `allowedSites` refuses this session
 * for this target account. Admin sessions: never. A missing / unknown site
 * reads as reception.
 */
export function siteRouteRefused(input: {
  sessionRole: string | null | undefined;
  targetSite: string | null | undefined;
  allowedSites: readonly Site[];
}): boolean {
  if (input.sessionRole === "admin") return false;
  const site = isSite(input.targetSite) ? input.targetSite : "reception";
  return !input.allowedSites.includes(site);
}

/** Pure decision: whether a reception-only route refuses this session for this target account. */
export function receptionOnlyRefused(input: {
  sessionRole: string | null | undefined;
  targetSite: string | null | undefined;
}): boolean {
  return siteRouteRefused({ ...input, allowedSites: ["reception"] });
}

/**
 * The 404 to return when this session may not use a route open only to
 * `allowedSites` on `targetUserId` (the scope the route resolved: the session
 * user, or the ?asUserId target for an admin), else null. No session → null
 * (the route already answered 401 before calling this). A missing target row
 * → null (the route answers as it does today).
 */
export async function siteOnlyRefusal(targetUserId: string, allowedSites: readonly Site[]): Promise<NextResponse | null> {
  const session = await auth();
  const sessionUserId = session?.user?.id;
  if (!sessionUserId) return null;
  const ids = sessionUserId === targetUserId ? [sessionUserId] : [sessionUserId, targetUserId];
  const rows = await db.select({ id: users.id, role: users.role, site: users.site }).from(users).where(inArray(users.id, ids));
  const sessionRow = rows.find((r) => r.id === sessionUserId);
  const targetRow = rows.find((r) => r.id === targetUserId);
  if (!targetRow) return null;
  return siteRouteRefused({ sessionRole: sessionRow?.role, targetSite: targetRow.site, allowedSites }) ? siteNotFound() : null;
}

/** siteOnlyRefusal for a reception-only route (vox and leads accounts refused). */
export async function receptionOnlyRefusal(targetUserId: string): Promise<NextResponse | null> {
  return siteOnlyRefusal(targetUserId, ["reception"]);
}
