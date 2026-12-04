// The one read behind the verified gate (lib/api/verified-gate.ts): is this
// account's e-mail verified? Its own module so the route tests can replace
// it without a database. Fails closed: no row → false.
import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

export async function loadEmailVerified(userId: string): Promise<boolean> {
  const [u] = await db.select({ emailVerified: users.emailVerified }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.emailVerified === true;
}
