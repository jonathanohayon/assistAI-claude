import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { phoneNumbers } from "@/lib/db/schema";
import { localNumberRule, type LocalNumberRule } from "@/lib/local-number-rule";

/** The account's rule (`timeZone`: its resolved zone). Throws when its numbers can't be read: never a guess. */
export async function loadLocalNumberRule(userId: string, timeZone: string): Promise<LocalNumberRule> {
  const rows = await db.select({ n: phoneNumbers.phoneNumber }).from(phoneNumbers).where(eq(phoneNumbers.userId, userId));
  return localNumberRule(timeZone, rows.map((r) => r.n));
}
