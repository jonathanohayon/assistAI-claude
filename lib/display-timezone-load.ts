// F4: the account's display time zone, the DB reader (server only). The pure
// rule is lib/display-timezone.ts.

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { displayTimeZone, siteDefaultTimeZone } from "@/lib/display-timezone";
import type { Site } from "@/lib/sites";

/**
 * The display zone of account `userId` (its users.time_zone, else the
 * default of `site`). Any error (no row, the DB down) → the site default.
 * Never throws.
 */
export async function loadDisplayTimeZone(userId: string, site: Site): Promise<string> {
  try {
    const [row] = await db.select({ timeZone: users.timeZone }).from(users).where(eq(users.id, userId)).limit(1);
    if (!row) return siteDefaultTimeZone(site);
    return displayTimeZone({ timeZone: row.timeZone, site });
  } catch {
    return siteDefaultTimeZone(site);
  }
}
