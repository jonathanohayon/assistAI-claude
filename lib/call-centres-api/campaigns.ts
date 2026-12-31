// The campaigns of an account of the call-centres app, as it reads them.
// SERVER-ONLY. Every query is bound to the acting account and to the app's
// mark (./campaign-window.ts): any other campaign is never seen here.

import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";

import { notTestContactSql } from "@/lib/campaigns/test-contact";
import { db } from "@/lib/db";
import { campaignContacts, campaigns, type Campaign as Row } from "@/lib/db/schema";
import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { getCampaignGoalFramings } from "@/lib/settings";

import { readAgentRow } from "./agent";
import { agentFromRow } from "./agent-row";
import { agentRefusal } from "./call-texts";
import { pausedBecauseOf } from "./campaign-pause";
import { campaignFromRow, NO_PROGRESS, statusesOf, type Campaign, type CampaignState, type Progress } from "./campaign-row";
import { isAppCampaignSql, isBrakedSql } from "./campaign-window";
import { inCallSql, triesSql, waitingSql } from "./contact-state";

export const theCampaignsOf = (accountId: string) => and(eq(campaigns.userId, accountId), isAppCampaignSql());
export const theCampaign = (accountId: string, id: string) => and(eq(campaigns.id, id), theCampaignsOf(accountId));

export async function hasAppCampaign(accountId: string, id: string): Promise<boolean> {
  const [known] = await db.select({ id: campaigns.id }).from(campaigns).where(theCampaign(accountId, id)).limit(1);
  return known !== undefined;
}

const CONTACT = "campaign_contacts";

/** Its contacts counted once each. The owner's own test calls are not among them. */
async function progressOf(ids: string[]): Promise<Map<string, Progress>> {
  if (ids.length === 0) return new Map();
  const { campaignId } = campaignContacts;
  const rows = await db
    .select({
      campaignId,
      callableTotal: sql<number>`count(*)::int`,
      called: sql<number>`count(*) FILTER (WHERE ${triesSql(CONTACT)} > 0)::int`,
      remaining: sql<number>`count(*) FILTER (WHERE ${waitingSql(CONTACT)})::int`,
      inCall: sql<number>`count(*) FILTER (WHERE ${inCallSql(CONTACT)})::int`,
    })
    .from(campaignContacts)
    .where(and(inArray(campaignId, ids), notTestContactSql()))
    .groupBy(campaignId);
  return new Map(
    rows.map(({ campaignId: id, ...n }) => [id, { ...NO_PROGRESS, ...n, done: n.callableTotal - n.remaining - n.inCall }]),
  );
}

/** What a call's texts are made from beside its campaign, agent and contact. */
const sharedTexts = async (accountId: string) => ({ accountSheet: await accountSheetForOutbound(accountId), framings: await getCampaignGoalFramings() });

/** The app's campaigns for rows of the account just read. */
export async function campaignsFromRows(accountId: string, rows: Row[]): Promise<Campaign[]> {
  if (rows.length === 0) return [];
  const anyPaused = rows.some((row) => row.status === "paused");
  const [progress, agentRow, shared, braked] = await Promise.all([
    progressOf(rows.map((row) => row.id)),
    readAgentRow(accountId),
    anyPaused ? sharedTexts(accountId) : null,
    anyPaused ? db.select({ id: campaigns.id }).from(campaigns).where(and(theCampaignsOf(accountId), isBrakedSql())) : [],
  ]);
  const agent = agentRow && agentFromRow(agentRow);
  // The agent as it now is.
  const agentFor = (row: Row) => (!agentRow || !shared ? "missing" : agentRefusal({ campaign: row, agent: agentRow, ...shared }) ? "outdated" : "ready");
  return rows.map((row) =>
    campaignFromRow(row, {
      agent,
      progress: progress.get(row.id) ?? NO_PROGRESS,
      pausedBecause:
        row.status === "paused" ? pausedBecauseOf(row, { anotherBraked: braked.some(({ id }) => id !== row.id), agent: agentFor(row) }) : null,
    }),
  );
}

export async function readCampaign(accountId: string, id: string): Promise<Campaign | null> {
  const [row] = await db.select().from(campaigns).where(theCampaign(accountId, id)).limit(1);
  return row ? (await campaignsFromRows(accountId, [row]))[0] : null;
}

export type CampaignPage = { limit: number; state: CampaignState | null; cursor: string | null; from: number };

/**
 * The newest first; of the same instant, the greatest id first. A page starts
 * after the campaign `cursor` names, wherever it now is, or at `from`. null =
 * the cursor names no campaign of the account.
 */
export async function listCampaigns(
  accountId: string,
  { limit, state, cursor, from }: CampaignPage,
): Promise<{ items: Campaign[]; nextCursor: string | null; total: number } | null> {
  const listed = and(theCampaignsOf(accountId), state ? inArray(campaigns.status, statusesOf(state)) : undefined);
  if (cursor && !(await hasAppCampaign(accountId, cursor))) return null;
  // Compared in the database: it keeps finer instants than a Date.
  const after = cursor ? sql`(${campaigns.createdAt}, ${campaigns.id}) < (SELECT c.created_at, c.id FROM campaigns c WHERE c.id = ${cursor})` : undefined;
  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(campaigns)
      .where(and(listed, after))
      .orderBy(desc(campaigns.createdAt), desc(campaigns.id))
      .limit(limit + 1)
      .offset(from),
    db.select({ total: sql<number>`count(*)::int` }).from(campaigns).where(listed),
  ]);
  const page = rows.slice(0, limit);
  return { items: await campaignsFromRows(accountId, page), nextCursor: rows.length > limit ? page[limit - 1].id : null, total };
}

export type SharedContacts = { campaignId: string; name: string; count: number };

/**
 * The account's other campaigns that hold a number still waiting in this one,
 * and how many of them, the newest first. null = no such campaign.
 */
export async function readSharedContacts(accountId: string, id: string): Promise<SharedContacts[] | null> {
  if (!(await hasAppCampaign(accountId, id))) return null;
  const waiting = db
    .selectDistinct({ phoneNumber: campaignContacts.phoneNumber })
    .from(campaignContacts)
    .where(and(eq(campaignContacts.campaignId, id), waitingSql(CONTACT), notTestContactSql()));
  return db
    .select({ campaignId: campaigns.id, name: campaigns.name, count: sql<number>`count(DISTINCT ${campaignContacts.phoneNumber})::int` })
    .from(campaigns)
    .innerJoin(campaignContacts, eq(campaignContacts.campaignId, campaigns.id))
    .where(and(theCampaignsOf(accountId), ne(campaigns.id, id), inArray(campaignContacts.phoneNumber, waiting), notTestContactSql()))
    .groupBy(campaigns.id)
    .orderBy(desc(campaigns.createdAt), desc(campaigns.id));
}
