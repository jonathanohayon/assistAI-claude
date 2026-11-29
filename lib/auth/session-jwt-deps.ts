// The real I/O behind sessionJwt (auth.ts → callbacks.jwt), in its own module
// so the DB suite runs the exact same reads. Explicit picks only: the session
// path never loads a full users row.

import { eq } from "drizzle-orm";

import type { SessionJwtDeps } from "@/lib/auth/session-jwt";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

export const sessionJwtDeps: SessionJwtDeps = {
  findByEmail: async (email) => {
    const [row] = await db
      .select({ id: users.id, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return row;
  },
  findPasswordHash: async (userId) => {
    const [row] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.passwordHash;
  },
};
