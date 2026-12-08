// Reception-only routes: a refusal for any account that is not a reception
// account.
//
// Some dashboard write routes belong only to the receptionist product (the
// agent config, the website scan, the WhatsApp test, call-me, the account-level
// client-agent test). They spend money or reach a third party. Each site has
// its own accounts (users.site), and proxy.ts does not route /api, so a vox or
// leads session could call these routes directly. Each of these routes calls
// receptionOnlyRefusal right after its scope is resolved, before anything is
// read from the body, written, sent, dialled, crawled or rendered.
//
// Rule (one rule for all of them):
//   - an ADMIN session is never refused: its own account, or any account it
//     acts for with ?asUserId=, whatever that account's site;
//   - a tenant session whose TARGET account's users.site is not "reception"
//     (vox, leads) → 404, empty body, cache-control: no-store (the same
//     answer as a sign-in route on a site that has none, lib/auth/site-auth.ts);
//   - a missing / unknown site reads as reception (the column default; the
//     column is NOT NULL and every sign-up path writes it explicitly);
//   - a missing target row → null: the route answers as it does today.
// The list of routes, and the classification of every other write route,
// is lib/api/site-route-table.ts (guarded by scripts/tests/site-route-table.test.ts).

import { inArray } from "drizzle-orm";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isSite } from "@/lib/sites";

/** The neutral 404 a refused account gets (no body, never cached). */
export function siteNotFound(): Response {
  return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
}

/** Pure decision: whether a reception-only route refuses this session for this target account. */
export function receptionOnlyRefused(input: {
  sessionRole: string | null | undefined;
  targetSite: string | null | undefined;
}): boolean {
  if (input.sessionRole === "admin") return false;
  const site = isSite(input.targetSite) ? input.targetSite : "reception";
  return site !== "reception";
}

/**
 * The 404 to return when this session may not use a reception-only route on
 * `targetUserId` (the scope the route resolved: the session user, or the
 * ?asUserId target for an admin), else null. No session → null (the route
 * already answered 401 before calling this).
 */
export async function receptionOnlyRefusal(targetUserId: string): Promise<Response | null> {
  const session = await auth();
  const sessionUserId = session?.user?.id;
  if (!sessionUserId) return null;
  const ids = sessionUserId === targetUserId ? [sessionUserId] : [sessionUserId, targetUserId];
  const rows = await db.select({ id: users.id, role: users.role, site: users.site }).from(users).where(inArray(users.id, ids));
  const sessionRow = rows.find((r) => r.id === sessionUserId);
  const targetRow = rows.find((r) => r.id === targetUserId);
  if (!targetRow) return null;
  return receptionOnlyRefused({ sessionRole: sessionRow?.role, targetSite: targetRow.site }) ? siteNotFound() : null;
}
