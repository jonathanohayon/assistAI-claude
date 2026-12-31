// What the limits and the path are worked out from. SERVER-ONLY. Every query
// is bound to the acting account.

import { and, desc, eq, gte, sql } from "drizzle-orm";

import { notTestContactSql } from "@/lib/campaigns/test-contact";
import { db } from "@/lib/db";
import { accountProductTrials, campaignCalls, campaignContacts, campaigns } from "@/lib/db/schema";

import { mayPlaceRealCalls } from "./activation";
import { readAgent } from "./agent";
import { theCampaignsOf } from "./campaigns";
import { limitsOf, type Limits } from "./limits";
import { pathOf, type Path, type PathCampaign } from "./path";

/**
 * The trial is the account's "sales" one, the only trial of this site, and
 * its minutes are the seconds of every campaign call stored since it started:
 * the reading that stops a call at dial time (lib/campaigns/sales-trial-gate.ts).
 * A conversation in the browser stores no seconds today, so none is counted.
 */
export async function readLimits(accountId: string): Promise<Limits> {
  // Its limits are not a trial's: no answer rather than a wrong one.
  if (mayPlaceRealCalls(accountId)) throw new Error("limits of an active account are not built");
  const [trial] = await db
    .select({ startedAt: accountProductTrials.startedAt, endsAt: accountProductTrials.endsAt, minutesIncluded: accountProductTrials.minutesIncluded })
    .from(accountProductTrials)
    .where(and(eq(accountProductTrials.userId, accountId), eq(accountProductTrials.product, "sales")))
    .limit(1);
  const [used] = await db
    .select({ seconds: sql<number>`coalesce(sum(${campaignCalls.durationSeconds}), 0)::int` })
    .from(campaignCalls)
    .where(and(eq(campaignCalls.userId, accountId), trial ? gte(campaignCalls.createdAt, trial.startedAt) : undefined));
  return limitsOf(trial ?? null, used.seconds, new Date());
}

/** The app's own only. By creation, then by id: two campaigns of the same instant always read in the same order. */
async function newestCampaign(accountId: string): Promise<PathCampaign> {
  const [campaign] = await db
    .select({ id: campaigns.id, startedAt: campaigns.startedAt })
    .from(campaigns)
    .where(theCampaignsOf(accountId))
    .orderBy(desc(campaigns.createdAt), desc(campaigns.id))
    .limit(1);
  if (!campaign) return null;
  // Neither the owner's own test calls, nor someone set aside before any call.
  const [lead] = await db
    .select({ id: campaignContacts.id })
    .from(campaignContacts)
    .where(
      and(
        eq(campaignContacts.campaignId, campaign.id),
        notTestContactSql(),
        sql`NOT (${campaignContacts.status} = 'skipped' AND ${campaignContacts.attempts} = 0)`,
      ),
    )
    .limit(1);
  return { id: campaign.id, launched: campaign.startedAt !== null, hasLeads: lead !== undefined };
}

export async function readPath(accountId: string): Promise<Path> {
  const [agent, limits, campaign] = await Promise.all([readAgent(accountId), readLimits(accountId), newestCampaign(accountId)]);
  return pathOf(agent !== null, limits, campaign);
}
