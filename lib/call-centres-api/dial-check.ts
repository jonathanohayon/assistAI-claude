// What stands between an account of the call-centres app and a call: the
// check made just before each dial, and the deletion of an agent beside it.
// SERVER-ONLY.
//
// A check locks the account, the campaign, the agent, then writes the
// contact: the order of a campaign's result and of the deletions. The
// deletion of an agent locks its row first, and only then looks for its
// calls. So whichever comes second sees the other: a call marked first
// refuses the deletion, an agent deleted first refuses the call.

import { and, eq, inArray, sql } from "drizzle-orm";

import { campaignCall, type CallContact, type CampaignCallInput } from "@/lib/agent/session-config/campaign-call";
import { outboundSessionInstructions } from "@/lib/agent/session-instructions";
import { alertAdmins } from "@/lib/alerts";
import { userIdOnSite } from "@/lib/auth/account-lookup";
import { afterTheOthersSql } from "@/lib/campaigns/claim";
import { stuckContactSql } from "@/lib/campaigns/release";
import { db } from "@/lib/db";
import { appSettings, campaignContacts, campaigns, outboundAgents, users, type OutboundAgent } from "@/lib/db/schema";
import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { logEvent } from "@/lib/logger";
import { isCallCentresAppAgent } from "@/lib/mission/store";
import { getCampaignGoalFramings } from "@/lib/settings";

import type { AppMission } from "./agent-row";
import { openingRules, openingSentence } from "./opening";
import { CALL_CENTRES_SITE } from "./site";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Why a campaign places no call: it has no agent of the app, or its agent's calls don't open with today's sentence and rules. */
export type AgentRefusal = "no_app_agent" | "agent_not_up_to_date";
/** "contact_text": the agent is right, but not once filled in with this contact. "not_running": paused since the contact was claimed. */
export type DialRefusal = AgentRefusal | "account_gone" | "contact_text" | "not_running";

class Refused extends Error {
  constructor(readonly refusal: DialRefusal) {
    super(refusal);
  }
}

const NOBODY: CallContact = { contactName: "", phoneNumber: "", vars: {} };

/** The texts as the call gets them, but for the block of its engine's languages, which comes after them. */
function opensRight(call: CampaignCallInput & { agent: OutboundAgent }): boolean {
  const sentence = openingSentence(call.agent.language, (call.agent.mission as AppMission).companyName);
  if (sentence === null) return false;
  const { greetingInstructions, instructionsInput } = campaignCall(call);
  return greetingInstructions.startsWith(sentence) && outboundSessionInstructions(instructionsInput).includes(openingRules(sentence));
}

/** Throws Refused, which undoes the mark; else the call may be placed, as long as `tx` holds these locks. */
async function checkAndMark<T extends CallContact>(
  tx: Tx,
  accountId: string,
  campaignId: string,
  shared: Pick<CampaignCallInput, "accountSheet" | "framings">,
  mark: (tx: Tx) => Promise<T[]>,
  running: boolean,
): Promise<T[]> {
  const [account] = await tx.select({ id: users.id }).from(users).where(userIdOnSite(CALL_CENTRES_SITE, accountId)).for("key share");
  if (!account) throw new Refused("account_gone");
  const [campaign] = await tx
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, account.id)))
    .for("key share");
  if (running && campaign && campaign.status !== "running") throw new Refused("not_running");
  if (!campaign?.agentId) throw new Refused("no_app_agent");
  const [agent] = await tx
    .select()
    .from(outboundAgents)
    .where(and(eq(outboundAgents.id, campaign.agentId), eq(outboundAgents.userId, account.id)))
    .for("key share");
  if (!agent || !isCallCentresAppAgent(agent.mission)) throw new Refused("no_app_agent");
  // Wrong with nobody's data: the agent's own fault, whoever is called.
  if (!opensRight({ campaign, agent, contact: NOBODY, ...shared })) throw new Refused("agent_not_up_to_date");
  // An accepted text ends the run of wrong ones. The campaign's lock comes before the contact's, as everywhere.
  const endsRun = wrongTextsOf(campaign.callWindow).length > 0;
  if (endsRun) await tx.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, campaign.id)).for("no key update");
  const marked = await mark(tx);
  if (!marked.every((contact) => opensRight({ campaign, agent, contact, ...shared }))) throw new Refused("contact_text");
  if (endsRun && marked.length > 0) await tx.update(campaigns).set({ callWindow: withoutWrongTexts }).where(eq(campaigns.id, campaign.id));
  return marked;
}

/**
 * Runs `mark`, the write that says a call is being dialled, in the check's
 * own transaction, and checks the texts of the contact it returns. "unread" =
 * the check itself failed: no call either. `running`: only while the campaign runs.
 */
export async function markIfAllowed<T extends CallContact>(
  accountId: string,
  campaignId: string,
  mark: (tx: Tx) => Promise<T[]>,
  { running = false } = {},
): Promise<{ ok: true; marked: T[] } | { ok: false; refusal: DialRefusal | "unread"; error?: unknown }> {
  try {
    const shared = { accountSheet: await accountSheetForOutbound(accountId), framings: await getCampaignGoalFramings() };
    const marked = await db.transaction((tx) => checkAndMark(tx, accountId, campaignId, shared, mark, running));
    await noteCheck("read");
    return { ok: true, marked };
  } catch (error) {
    await noteCheck(error instanceof Refused ? "read" : "unread");
    return error instanceof Refused ? { ok: false, refusal: error.refusal } : { ok: false, refusal: "unread", error };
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

/** campaigns.call_window, a key of ours that no screen reads: the ids of its contacts set aside since the last accepted text. A change of the call hours writes the column anew, and the run with it. */
const WRONG_TEXTS = "wrongTexts";
/** This many contacts in a row: the fault is not theirs. */
const WRONG_TEXTS_LIMIT = 3;
const withoutWrongTexts = sql`${campaigns.callWindow} - ${WRONG_TEXTS}::text`;

function wrongTextsOf(callWindow: unknown): string[] {
  const ids = (callWindow as Record<string, unknown> | null)?.[WRONG_TEXTS];
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}

/**
 * A contact whose own text is wrong: 'failed', no attempt counted, no call (a
 * dial that fails leaves its attempts). A final status, so no turn takes it
 * again. The third in a row pauses the campaign instead, and puts the three
 * back behind the others who wait. The campaign's lock makes two turns count
 * one after the other.
 */
export async function setAside(accountId: string, campaignId: string, contactId: string): Promise<void> {
  const done = await db.transaction(async (tx) => {
    const [campaign] = await tx
      .select({ status: campaigns.status, callWindow: campaigns.callWindow })
      .from(campaigns)
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, accountId)))
      .for("no key update");
    if (!campaign) return null;
    const aside = await tx
      .update(campaignContacts)
      .set({ status: "failed", claimedAt: null, nextAttemptAt: null, attempts: sql`greatest(${campaignContacts.attempts} - 1, 0)` })
      .where(and(eq(campaignContacts.id, contactId), eq(campaignContacts.status, "claimed")))
      .returning({ id: campaignContacts.id });
    if (aside.length === 0) return null;
    const wrong = [...new Set([...wrongTextsOf(campaign.callWindow), contactId])];
    if (wrong.length < WRONG_TEXTS_LIMIT) {
      await tx
        .update(campaigns)
        .set({ callWindow: sql`${campaigns.callWindow} || jsonb_build_object(${WRONG_TEXTS}::text, ${JSON.stringify(wrong)}::jsonb)` })
        .where(eq(campaigns.id, campaignId));
      return { paused: false };
    }
    await tx
      .update(campaigns)
      .set({ callWindow: withoutWrongTexts, updatedAt: sql`now()`, ...(campaign.status === "running" ? { status: "paused" } : {}) })
      .where(eq(campaigns.id, campaignId));
    await tx
      .update(campaignContacts)
      .set({ status: "queued", nextAttemptAt: afterTheOthersSql() })
      .where(and(eq(campaignContacts.campaignId, campaignId), inArray(campaignContacts.id, wrong), eq(campaignContacts.status, "failed")));
    return { paused: true };
  });
  if (!done) return;
  await logEvent({
    source: "web",
    event: "campaign_dial_skipped",
    message: "Not dialled: contact_text",
    userId: accountId,
    metadata: { campaignId, contactId, reason: "contact_text" },
  });
  if (!done.paused) return;
  await logPause(accountId, campaignId, "call_text_wrong");
  // Told at any hour: nothing repeats it, the campaign no longer runs.
  await alertAdmins({
    key: `call_text_wrong:${campaignId}`,
    subject: "Call centres: a campaign was paused, its calls' texts are wrong",
    body: `Campaign ${campaignId}: ${WRONG_TEXTS_LIMIT} contacts in a row were not called, because their call would not open as it should. The campaign is paused and they wait again. Check its agent, then the columns of its contact file.`,
    dedupMs: DAY_MS,
  });
}

/** Pauses a running campaign. The reason is in the event, where the live view of a campaign reads its other reasons. */
export async function pauseCampaign(accountId: string, campaignId: string, reason: AgentRefusal): Promise<void> {
  const paused = await db
    .update(campaigns)
    .set({ status: "paused", updatedAt: sql`now()` })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, accountId), eq(campaigns.status, "running")))
    .returning({ id: campaigns.id });
  if (paused.length > 0) await logPause(accountId, campaignId, reason);
}

async function logPause(accountId: string, campaignId: string, reason: AgentRefusal | "call_text_wrong"): Promise<void> {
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
