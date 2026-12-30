// What stands between an account of the call-centres app and a call: the
// check made just before each dial, and the deletion of an agent beside it.
// SERVER-ONLY.
//
// A check locks the account, the campaign, the agent, then writes the
// contact: the order of a campaign's result and of the deletions. The
// deletion of an agent locks its row first, and only then looks for its
// calls. So whichever comes second sees the other: a call marked first
// refuses the deletion, an agent deleted first refuses the call.

import { and, eq, sql } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { userIdOnSite } from "@/lib/auth/account-lookup";
import { stuckContactSql } from "@/lib/campaigns/release";
import { db } from "@/lib/db";
import { appSettings, campaignContacts, campaigns, outboundAgents, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { isCallCentresAppAgent } from "@/lib/mission/store";

import type { AppMission } from "./agent-row";
import { openingSentence } from "./opening";
import { CALL_CENTRES_SITE } from "./site";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Why a campaign places no call: it has no agent of the app, or its agent's stored greeting is not today's. */
export type AgentRefusal = "no_app_agent" | "agent_not_up_to_date";
export type DialRefusal = AgentRefusal | "account_gone";

/** null = the call may be placed, as long as the caller's transaction holds these locks. */
async function dialRefusal(tx: Tx, accountId: string, campaignId: string): Promise<DialRefusal | null> {
  const [account] = await tx.select({ id: users.id }).from(users).where(userIdOnSite(CALL_CENTRES_SITE, accountId)).for("key share");
  if (!account) return "account_gone";
  const [campaign] = await tx
    .select({ agentId: campaigns.agentId })
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, account.id)))
    .for("key share");
  if (!campaign?.agentId) return "no_app_agent";
  const [agent] = await tx
    .select({ mission: outboundAgents.mission, language: outboundAgents.language, greeting: outboundAgents.greeting })
    .from(outboundAgents)
    .where(and(eq(outboundAgents.id, campaign.agentId), eq(outboundAgents.userId, account.id)))
    .for("key share");
  if (!agent || !isCallCentresAppAgent(agent.mission)) return "no_app_agent";
  const sentence = openingSentence(agent.language, (agent.mission as AppMission).companyName);
  return sentence !== null && agent.greeting.startsWith(sentence) ? null : "agent_not_up_to_date";
}

/**
 * Runs `mark`, the write that says a call is being dialled, in the check's
 * own transaction. "unread" = the check itself failed: no call either.
 */
export async function markIfAllowed<T>(
  accountId: string,
  campaignId: string,
  mark: (tx: Tx) => Promise<T>,
): Promise<{ ok: true; marked: T } | { ok: false; refusal: DialRefusal | "unread"; error?: unknown }> {
  try {
    const read = await db.transaction(async (tx) => {
      const refusal = await dialRefusal(tx, accountId, campaignId);
      return refusal ? { ok: false as const, refusal } : { ok: true as const, marked: await mark(tx) };
    });
    await noteCheck("read");
    return read;
  } catch (error) {
    await noteCheck("unread");
    return { ok: false, refusal: "unread", error };
  }
}

/** The app_settings row of a run of failed checks: its value is when the run began (ms), its updated_at the last failure. */
export const UNREAD_SETTING = "call_check_unread";
/** An admin is told once the checks have failed in a row for this long. */
const UNREAD_ALERT_MINUTES = 15;
/** With no check at all for this long, the next failure begins another run. */
const UNREAD_GAP_MINUTES = 20;
const DAY_MS = 24 * 3600_000;

/** Never throws: a fault here changes nothing for the call. */
async function noteCheck(result: "read" | "unread"): Promise<void> {
  try {
    if (result === "read") {
      await db.delete(appSettings).where(eq(appSettings.key, UNREAD_SETTING));
      return;
    }
    const [run] = (await db.execute(sql`
      INSERT INTO app_settings AS s (key, value, updated_at)
      VALUES (${UNREAD_SETTING}, (extract(epoch FROM now()) * 1000)::bigint::text, now())
      ON CONFLICT (key) DO UPDATE SET
        value = CASE WHEN s.updated_at < now() - make_interval(mins => ${UNREAD_GAP_MINUTES}::int) THEN EXCLUDED.value ELSE s.value END,
        updated_at = now()
      RETURNING s.value AS since, (extract(epoch FROM now()) * 1000 - s.value::bigint)::bigint::text AS lasted
    `)) as unknown as { since: string; lasted: string }[];
    if (!run || Number(run.lasted) < UNREAD_ALERT_MINUTES * 60_000) return;
    // One alert a run: the key holds its beginning. In quiet hours nothing is recorded, a later failure tells.
    await alertAdmins({
      key: `${UNREAD_SETTING}:${run.since}`,
      subject: "Call centres: the check before a call keeps failing",
      body: `No call of these accounts has been placed since ${new Date(Number(run.since)).toISOString().slice(0, 16).replace("T", " ")} UTC: the check made before each one can't be read. Their contacts wait and are tried again every few minutes.\nCheck the server logs for "[call-check] failed".`,
      dedupMs: 7 * DAY_MS,
      severity: "warning",
    });
  } catch (e) {
    console.error("[call-check] result not recorded:", e instanceof Error ? e.name : "unknown");
  }
}

/**
 * Places the call while the account cannot be deleted: a deletion that came
 * first means no call (null), one that comes now
 * comes after the call. The mark is committed before: nothing here writes.
 */
export async function dialWhileAccountExists<T>(accountId: string, dial: () => Promise<T>): Promise<T | null> {
  let placed: { result: T } | null = null;
  try {
    return await db.transaction(async (tx) => {
      const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, accountId)).for("key share");
      if (!account) return null;
      placed = { result: await dial() };
      return placed.result;
    });
  } catch (e) {
    // The call was placed and only the end of the transaction failed: never dialled again.
    const done = placed as { result: T } | null;
    if (done) return done.result;
    throw e;
  }
}

/** Pauses a running campaign. The reason is in the event, where the live view of a campaign reads its other reasons. */
export async function pauseCampaign(accountId: string, campaignId: string, reason: AgentRefusal): Promise<void> {
  const paused = await db
    .update(campaigns)
    .set({ status: "paused", updatedAt: sql`now()` })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, accountId), eq(campaigns.status, "running")))
    .returning({ id: campaigns.id });
  if (paused.length === 0) return;
  await logEvent({
    source: "web",
    event: "campaign_pause",
    message: `Campaign paused: ${reason}`,
    userId: accountId,
    metadata: { campaignId, action: "pause", status: "paused", reason },
  });
}

/** The 409 to a deletion while the agent is on a call. */
export const AGENT_ON_CALL = "agent_on_call";

/**
 * Deletes an outbound agent. false = it is the app's, and one of its calls is
 * being dialled or in progress; any other agent is always deleted. A claim older than 10 minutes (lib/campaigns/claim.ts) or a
 * call longer than any can be (lib/campaigns/release.ts) no longer counts.
 */
export async function deleteAgent(agent: { id: string; mission: unknown }): Promise<boolean> {
  const agentId = agent.id;
  if (!isCallCentresAppAgent(agent.mission)) {
    await db.delete(outboundAgents).where(eq(outboundAgents.id, agentId));
    return true;
  }
  return db.transaction(async (tx) => {
    await tx.select({ id: outboundAgents.id }).from(outboundAgents).where(eq(outboundAgents.id, agentId)).for("update");
    const [onCall] = await tx
      .select({ id: campaignContacts.id })
      .from(campaignContacts)
      .innerJoin(campaigns, eq(campaigns.id, campaignContacts.campaignId))
      .where(
        and(
          eq(campaigns.agentId, agentId),
          sql`((${campaignContacts.status} = 'claimed' AND ${campaignContacts.claimedAt} > now() - interval '10 minutes')
            OR (${campaignContacts.status} = 'calling' AND NOT ${stuckContactSql("campaign_contacts")}))`,
        ),
      )
      .limit(1);
    if (onCall) return false;
    await tx.delete(outboundAgents).where(eq(outboundAgents.id, agentId));
    return true;
  });
}
