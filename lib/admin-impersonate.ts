import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Resolves the effective `userId` a dashboard read / write is scoped to:
//   - by default: the signed-in user;
//   - with `?asUserId=<uuid>`, when the caller's own row has role 'admin'
//     AND the target user is on the SAME site as the caller's own row
//     (accounts are per site: a reception admin acts on reception users
//     only, a vox admin on vox users only): that target user. This lets an
//     admin audit a tenant (e.g. /admin/users/[userId]/logs) without
//     duplicating endpoints / UI.
//
// Returns `{ forbidden: true }` when a foreign `asUserId` is asked by a
// non-admin, or targets a user of another site (the endpoint then answers
// 403). A target id with no row is returned as is (unchanged: the endpoint
// finds nothing for it).
export async function resolveScopeUserId(opts: {
  sessionUserId: string;
  asUserId: string | null;
}): Promise<{ userId: string } | { forbidden: true }> {
  if (!opts.asUserId || opts.asUserId === opts.sessionUserId) {
    return { userId: opts.sessionUserId };
  }
  const [me] = await db
    .select({ role: users.role, site: users.site })
    .from(users)
    .where(eq(users.id, opts.sessionUserId))
    .limit(1);
  if (me?.role !== "admin") return { forbidden: true };
  // Not a UUID: never sent to the DB here (a uuid column rejects it); returned
  // as is, exactly as before this check.
  if (UUID_RE.test(opts.asUserId)) {
    const [target] = await db.select({ site: users.site }).from(users).where(eq(users.id, opts.asUserId)).limit(1);
    if (target && target.site !== me.site) return { forbidden: true };
  }
  return { userId: opts.asUserId };
}
