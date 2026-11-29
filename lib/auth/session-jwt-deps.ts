// The real I/O behind sessionJwt (auth.ts → callbacks.jwt), in its own module
// so the DB suite runs the exact same reads. Explicit picks only: the session
// path never loads a full users row.

import { currentSite, siteEmailMatch, userIdOnSite } from "@/lib/auth/account-lookup";
import type { SessionJwtDeps } from "@/lib/auth/session-jwt";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

export const sessionJwtDeps: SessionJwtDeps = {
  site: currentSite,
  findByEmail: async (email, site) => {
    const [row] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return row;
  },
  findPasswordHash: async (userId, site) => {
    const [row] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(userIdOnSite(site, userId))
      .limit(1);
    return row?.passwordHash;
  },
};
