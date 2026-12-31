// The campaigns of the call-centres app in the dashboard: shown there, and
// paused there, nothing else. Any other campaign goes through here unchanged.
// SERVER-ONLY.

import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { liftBrake, pauseFromDashboard } from "@/lib/call-centres-api/campaign-brake";
import { isAppWindow } from "@/lib/call-centres-api/campaign-window";
import { hasAppCampaign } from "@/lib/call-centres-api/campaigns";
import { isTimeout } from "@/lib/call-centres-api/check-limits";
import { db } from "@/lib/db";
import { campaigns, type Campaign } from "@/lib/db/schema";
import { MANAGED_IN_APP } from "@/lib/mission/store";
import { isUuid } from "@/lib/uuid";

/** A lock not free in time: nothing was changed, the same can be asked again. */
const inTime = <T>(write: Promise<T>): Promise<T | "unavailable"> =>
  write.catch((e: unknown) => {
    if (isTimeout(e)) return "unavailable";
    throw e;
  });
const unavailable = () => NextResponse.json({ error: "unavailable" }, { status: 503 });
const refused = () => NextResponse.json({ error: MANAGED_IN_APP }, { status: 409 });

/** The 409 to a change, an import, a test call or a deletion of such a campaign; null = go on. */
export const managedCampaignRefusal = (campaign: Pick<Campaign, "callWindow">): NextResponse | null => (isAppWindow(campaign.callWindow) ? refused() : null);

/** The same by its id, for a route that asks other things before it reads the campaign. */
export async function managedCampaignRefusalById(accountId: string, id: string): Promise<NextResponse | null> {
  if (!isUuid(id)) return null;
  const [campaign] = await db
    .select({ callWindow: campaigns.callWindow })
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, accountId)))
    .limit(1);
  return campaign ? managedCampaignRefusal(campaign) : null;
}

/**
 * A campaign as a browser gets it: any other one is given back as it is. Of
 * the app's, `pausedByAdmin` is all that is said of an admin's pause.
 */
export function campaignForBrowser<T extends Pick<Campaign, "callWindow">>(campaign: T): T & { managedInApp?: true; pausedByAdmin?: boolean } {
  if (!isAppWindow(campaign.callWindow)) return campaign;
  // The four fields of the call hours, each by its name: whatever else is kept beside them stays here.
  const { timezone, days, startHour, endHour } = campaign.callWindow;
  const callWindow = { timezone, days, startHour, endHour } as Campaign["callWindow"];
  return { ...campaign, callWindow, managedInApp: true, pausedByAdmin: "brake" in campaign.callWindow };
}

/** A contact as a browser gets it: a date before 2000 only says its place among those who wait (lib/campaigns/claim.ts). */
export const contactForBrowser = <T extends { nextAttemptAt: Date | null }>(contact: T): T =>
  contact.nextAttemptAt && contact.nextAttemptAt.getTime() < Date.UTC(2000, 0) ? { ...contact, nextAttemptAt: null } : contact;

/** The admin acting for the account (?asUserId, checked by resolveTargetUserId), or null for its owner. */
async function adminFor(accountId: string): Promise<string | null> {
  const actor = (await auth())?.user?.id;
  return actor && actor !== accountId ? actor : null;
}

/** An action of the dashboard on a campaign of the app; null = the campaign is another one. */
export async function managedCampaignAction(accountId: string, campaign: Campaign, action: string): Promise<NextResponse | null> {
  if (!isAppWindow(campaign.callWindow)) return null;
  if (action !== "pause") return refused();
  const paused = await inTime(pauseFromDashboard(accountId, campaign.id, await adminFor(accountId)));
  if (paused === "unavailable") return unavailable();
  if (!paused) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (paused === "invalid_transition") return NextResponse.json({ error: paused, from: campaign.status, action }, { status: 409 });
  return NextResponse.json({ campaign: campaignForBrowser(paused) });
}

/** The action of an admin only, for the app's campaigns only. */
export const LIFT_ACTION = "lift";
/** null = not a campaign of the app: there is no such action. */
export async function liftManagedCampaign(accountId: string, id: string): Promise<NextResponse | null> {
  if (!isUuid(id)) return null;
  const adminId = await adminFor(accountId);
  if (!adminId) return (await hasAppCampaign(accountId, id)) ? NextResponse.json({ error: "Forbidden" }, { status: 403 }) : null;
  const lifted = await inTime(liftBrake(accountId, id, adminId));
  if (lifted === "unavailable") return unavailable();
  return lifted && NextResponse.json({ campaign: campaignForBrowser(lifted) });
}
