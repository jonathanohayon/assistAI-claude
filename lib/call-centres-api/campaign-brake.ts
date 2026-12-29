// The dashboard's pause of a campaign of the call-centres app. SERVER-ONLY.
//
// Its owner pauses it, no more. An admin acting for the account puts the
// brake on: the campaign is paused, the account's other running ones too, and
// none can be resumed until an admin lifts it, which leaves them all paused.
// The account's row is locked first, as for any change of a campaign's state.

import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { campaigns, type Campaign as Row } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

import { theCampaign, theCampaignsOf } from "./campaigns";
import { lockAccount, lockCampaign } from "./campaign-writes";

/** null = no such campaign. "invalid_transition" = nothing to pause in the state it is in. */
export async function pauseFromDashboard(accountId: string, id: string, adminId: string | null): Promise<Row | "invalid_transition" | null> {
  const done = await db.transaction(async (tx) => {
    const held = (await lockAccount(tx, accountId)) ? await lockCampaign(tx, accountId, id) : null;
    if (!held) return null;
    if (held.status !== "running" && !(adminId && held.status === "paused")) return "invalid_transition";
    const others = adminId
      ? await tx
          .select({ id: campaigns.id })
          .from(campaigns)
          .where(and(theCampaignsOf(accountId), ne(campaigns.id, id), eq(campaigns.status, "running")))
          .orderBy(asc(campaigns.id))
          .for("no key update")
      : [];
    // One already on stays as it was put. Written over the stored value, whatever it holds.
    const brake = JSON.stringify({ brake: { by: adminId, at: new Date().toISOString() } });
    const [paused] = await tx
      .update(campaigns)
      .set({ status: "paused", updatedAt: sql`now()`, ...(adminId ? { callWindow: sql`${brake}::jsonb || ${campaigns.callWindow}` } : {}) })
      .where(theCampaign(accountId, id))
      .returning();
    if (others.length > 0) {
      await tx
        .update(campaigns)
        .set({ status: "paused", updatedAt: sql`now()` })
        .where(and(theCampaignsOf(accountId), inArray(campaigns.id, others.map((other) => other.id))));
    }
    return { paused, stopped: [...(held.status === "running" ? [id] : []), ...others.map((other) => other.id)] };
  });
  if (!done || typeof done === "string") return done;
  for (const campaignId of done.stopped) {
    await logEvent({ source: "web", event: "campaign_pause", message: "Campaign paused", userId: accountId, metadata: { campaignId, action: "pause", status: "paused" } });
  }
  return done.paused;
}

/** The campaign is not resumed. null = no such campaign. */
export async function liftBrake(accountId: string, id: string): Promise<Row | null> {
  const row = await db.transaction(async (tx) => {
    const held = (await lockAccount(tx, accountId)) ? await lockCampaign(tx, accountId, id) : null;
    if (!held) return null;
    const [lifted] = await tx
      .update(campaigns)
      .set({ callWindow: sql`${campaigns.callWindow} - 'brake'`, updatedAt: sql`now()` })
      .where(theCampaign(accountId, id))
      .returning();
    return lifted;
  });
  if (row) await logEvent({ source: "web", event: "campaign_brake_lifted", message: "Campaign can be resumed again", userId: accountId, metadata: { campaignId: id } });
  return row;
}
