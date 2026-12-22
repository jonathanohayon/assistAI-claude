import { eq } from "drizzle-orm";

import { accountTimeZone } from "@/lib/account-timezone";
import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import { loadLocalNumberRule } from "@/lib/local-number-rule-load";
import { parseOwnerWhatsapp, type OwnerWhatsappParse } from "@/lib/owner-whatsapp";

/** parseOwnerWhatsapp for this account: its stored number, its zone, its own numbers. */
export async function ownerWhatsappToSave(userId: string, raw: unknown): Promise<OwnerWhatsappParse> {
  const [row] = await db
    .select({ stored: agentConfigs.ownerWhatsapp, timeZone: users.timeZone })
    .from(agentConfigs)
    .innerJoin(users, eq(users.id, agentConfigs.userId))
    .where(eq(agentConfigs.userId, userId))
    .limit(1);
  return parseOwnerWhatsapp(raw, row?.stored ?? "", async () =>
    row ? loadLocalNumberRule(userId, accountTimeZone({ id: userId, timeZone: row.timeZone })) : "unknown",
  );
}
