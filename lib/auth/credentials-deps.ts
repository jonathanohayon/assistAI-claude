// The real I/O behind credentialsAuthorize (auth.ts's Credentials provider),
// in its own module so the DB suite runs the exact same lookup and compare.

import bcrypt from "bcryptjs";
import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import type { CredentialsAuthorizeDeps } from "@/lib/auth/credentials-authorize";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

export const credentialsDeps: CredentialsAuthorizeDeps = {
  site: currentSite,
  // SITE2: the account of this e-mail on THIS site only. Another site's
  // account is not found, so it is refused exactly like an unknown e-mail.
  findUser: async (email, site) => {
    const [user] = await db
      .select({ id: users.id, email: users.email, passwordHash: users.passwordHash })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return user;
  },
  compare: (password, hash) => bcrypt.compare(password, hash),
  log: logEvent,
};
