// The real I/O behind credentialsAuthorize (auth.ts's Credentials provider),
// in its own module so the DB suite runs the exact same lookup and compare.

import bcrypt from "bcryptjs";
import { currentSite, siteEmailMatch } from "@/lib/auth/account-lookup";
import type { CredentialsAuthorizeDeps } from "@/lib/auth/credentials-authorize";
import { signInFailureAlert, signInLimitKey } from "@/lib/auth/sign-in-limit";
import { countAccountSignInFailure, refundSignInAttempt, reserveSignInAttempt } from "@/lib/auth/sign-in-limit-db";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

export const credentialsDeps: CredentialsAuthorizeDeps = {
  site: currentSite,
  // SITE2: the account of this e-mail on THIS site only. Another site's
  // account is not found, so it is refused exactly like an unknown e-mail.
  findUser: async (email, site) => {
    const [user] = await db
      .select({ id: users.id, email: users.email, passwordHash: users.passwordHash, emailVerified: users.emailVerified })
      .from(users)
      .where(siteEmailMatch(site, email))
      .limit(1);
    return user;
  },
  compare: (password, hash) => bcrypt.compare(password, hash),
  log: logEvent,
  limit: {
    hashKey: () => signInLimitKey(process.env),
    reserve: reserveSignInAttempt,
    refund: refundSignInAttempt,
    countAccountFailure: countAccountSignInFailure,
    alert: async ({ accountId, count, day }) => {
      // Lazy import: the senders load only when an account reaches the threshold.
      const { alertAdmins } = await import("@/lib/alerts");
      await alertAdmins(signInFailureAlert(accountId, count, day));
    },
  },
};
