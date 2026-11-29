// The real I/O behind credentialsAuthorize (auth.ts's Credentials provider),
// in its own module so the DB suite runs the exact same lookup and compare.

import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";

import type { CredentialsAuthorizeDeps } from "@/lib/auth/credentials-authorize";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

export const credentialsDeps: CredentialsAuthorizeDeps = {
  findUser: async (email) => {
    const [user] = await db
      .select({ id: users.id, email: users.email, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return user;
  },
  compare: (password, hash) => bcrypt.compare(password, hash),
  log: logEvent,
};
