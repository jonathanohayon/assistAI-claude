// The real I/O behind jwtCallback (auth.ts → callbacks.jwt), in its own
// module so the DB suite runs the exact same lookup.

import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import type { JwtCallbackDeps } from "@/lib/auth/jwt-callback";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

export const jwtDeps: JwtCallbackDeps = {
  site: currentSite,
  findUserIdBySiteEmail: async (site, email) => {
    const [dbu] = await db.select({ id: users.id }).from(users).where(siteEmailMatch(site, email)).limit(1);
    return dbu?.id ?? null;
  },
};
