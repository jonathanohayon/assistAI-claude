// The account's site, read from users.site (unknown / missing → reception,
// lib/site-url.ts accountSite). SERVER-ONLY (lib/db). Used by the site-aware
// early sender check of the send routes (lib/site-email.ts siteSenderReady).
import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { accountSite } from "@/lib/site-url";
import type { Site } from "@/lib/sites";

export async function loadAccountSite(userId: string): Promise<Site> {
  const [u] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
  return accountSite(u?.site);
}
