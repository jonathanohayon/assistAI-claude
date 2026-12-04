import { eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { accountProducts } from "@/lib/products";
import { accountSite } from "@/lib/site-url";

export const dynamic = "force-dynamic";

// SITE7: GET /api/dashboard/me — the signed-in account's own identity and
// state, for the vox "Réglages" page (V9). The SESSION's account only: no
// ?asUserId (an admin reads a tenant through /api/admin/*), no body.
// Read-only; it never returns a secret column (no password hash, no Google
// token): `hasPassword` is a boolean so the page knows whether
// POST /api/dashboard/set-password will ask for the current password.
//   200 {
//     displayName, email, site, locale, emailVerified, hasPassword,
//     subscription: { status, plan, trialEndsAt (ISO | null) },
//     products: lib/products.ts AccountProducts
//       ({ base, addons, entries, source, trials, notifyRequested })
//   }
//   401 { error: "unauthorized" }   no session (or an ended one)
//   404 { error: "not_found" }      the session's account no longer exists
export async function GET(req: Request) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;

  const [u] = await db
    .select({
      displayName: users.displayName,
      email: users.email,
      site: users.site,
      locale: users.locale,
      emailVerified: users.emailVerified,
      // A boolean computed in SQL: the hash itself never leaves the database.
      hasPassword: sql<boolean>`${users.passwordHash} <> ''`,
      subscriptionStatus: users.subscriptionStatus,
      subscriptionPlan: users.subscriptionPlan,
      trialEndsAt: users.trialEndsAt,
    })
    .from(users)
    .where(eq(users.id, guard.userId))
    .limit(1);
  if (!u) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const products = await accountProducts(guard.userId);
  return NextResponse.json(
    {
      displayName: u.displayName,
      email: u.email,
      site: accountSite(u.site),
      locale: u.locale,
      emailVerified: u.emailVerified,
      hasPassword: u.hasPassword === true,
      subscription: {
        status: u.subscriptionStatus,
        plan: u.subscriptionPlan,
        trialEndsAt: u.trialEndsAt ? u.trialEndsAt.toISOString() : null,
      },
      products,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
