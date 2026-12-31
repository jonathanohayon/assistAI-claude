// What stands between an account of the call-centres app and a call: the
// check made just before each dial, and the deletion of an agent beside it.
// SERVER-ONLY.
//
// A check locks the account, the agent, the campaign, then writes the
// contact. The deletion of an agent locks its row first, and only then looks
// for its calls. So whichever comes second sees the other: a call marked first
// refuses the deletion, an agent deleted first refuses the call.

import { and, eq, inArray, sql } from "drizzle-orm";

import type { CallContact, CampaignCallInput } from "@/lib/agent/session-config/campaign-call";
import { alertAdmins } from "@/lib/alerts";
import { userIdOnSite } from "@/lib/auth/account-lookup";
import { afterTheOthersSql } from "@/lib/campaigns/claim";
import { stuckContactSql } from "@/lib/campaigns/release";
import { isTestContact } from "@/lib/campaigns/test-contact";
import { db } from "@/lib/db";
import { appSettings, campaignContacts, campaigns, outboundAgents, users } from "@/lib/db/schema";
import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { logEvent } from "@/lib/logger";
import { isCallCentresAppAgent } from "@/lib/mission/store";
import { getCampaignGoalFramings } from "@/lib/settings";

import { afterwards, isTimeout } from "./check-limits";
import { agentRefusal, opensRight, textsFor, type AgentRefusal, type CallTexts, type TextRefusal } from "./call-texts";
import { onOwnConnection, type Tx, Undo, Unreached, writer, type Write } from "./own-connection";
import { isAppCampaignSql } from "./campaign-window";
import { CALL_CENTRES_SITE } from "./site";
import { hasSlowChecks } from "./slow-checks";

/** "campaign_changed": paused, or given another agent, since the contact was claimed. */
export type DialRefusal = TextRefusal | "account_gone" | "campaign_changed";

class Refused extends Undo {
  constructor(readonly refusal: DialRefusal) {
    super(refusal);
  }
}

/**
 * Throws Refused, or TimedOut, which undoes the mark; else the call may be
 * placed once `tx` commits. The agent's row is locked before the campaign's,
 * as an agent's deletion does; a pause waits for the mark, or is seen by it.
 */
async function checkAndMark<T extends CallContact>(
  tx: Tx,
  accountId: string,
  campaignId: string,
  mark: (tx: Tx) => Promise<T[]>,
  running: boolean,
  inTime: () => void,
): Promise<{ marked: T[]; slowBefore: boolean }> {
  const shared: Pick<CampaignCallInput, "accountSheet" | "framings"> = {
    accountSheet: await accountSheetForOutbound(accountId, tx),
    framings: await getCampaignGoalFramings(tx),
  };
  const [account] = await tx.select({ id: users.id }).from(users).where(userIdOnSite(CALL_CENTRES_SITE, accountId)).for("key share");
  if (!account) throw new Refused("account_gone");
  const own = and(eq(campaigns.id, campaignId), eq(campaigns.userId, account.id));
  const [seen] = await tx.select({ agentId: campaigns.agentId }).from(campaigns).where(own);
  const [agent] = seen?.agentId ? await tx.select().from(outboundAgents).where(eq(outboundAgents.id, seen.agentId)).for("key share") : [];
  const [campaign] = await tx.select().from(campaigns).where(own).for("no key update");
  if (running && campaign && campaign.status !== "running") throw new Refused("campaign_changed");
  if (campaign?.agentId && campaign.agentId !== seen?.agentId) throw new Refused("campaign_changed");
  if (!campaign?.agentId || !agent) throw new Refused("no_app_agent");
  const refusal = agentRefusal({ campaign, agent, ...shared });
  if (refusal) throw new Refused(refusal);
  inTime();
  const marked = await mark(tx);
  if (!marked.every((contact) => opensRight(agent, textsFor({ campaign, agent, contact, ...shared })))) throw new Refused("contact_text");
  // An accepted text ends the run of wrong ones; a test call's is nobody's.
  if (wrongTextsOf(campaign.callWindow).length > 0 && marked.some((contact) => !isTestContact(contact.vars))) {
    await tx.update(campaigns).set({ callWindow: withoutWrongTexts }).where(own);
  }
  return { marked, slowBefore: hasSlowChecks(campaign.callWindow) };
}

/**
 * Runs `mark`, the write that says a call is being dialled, in the check's
 * own transaction, and checks the texts of the contact it returns. "unread" =
 * the check itself failed, took too long, or had no connection (`why`): no
 * call either. A mark saved too late stays, with no call.
 * `running`: only while the campaign runs. `slowBefore`: the campaign counts
 * timeouts (./slow-checks.ts). The caller says noteCheck afterwards.
 */
export async function markIfAllowed<T extends CallContact>(
  accountId: string,
  campaignId: string,
  mark: (tx: Tx) => Promise<T[]>,
  { running = false } = {},
): Promise<
  { ok: true; marked: T[]; slowBefore: boolean } | { ok: false; refusal: DialRefusal } | { ok: false; refusal: "unread"; why: "failed" | "timeout" | Unreached["why"]; error: unknown }
> {
  try {
    return { ok: true, ...(await onOwnConnection((tx, inTime) => checkAndMark(tx, accountId, campaignId, mark, running, inTime))) };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, refusal: error.refusal };
    return { ok: false, refusal: "unread", why: error instanceof Unreached ? error.why : isTimeout(error) ? "timeout" : "failed", error };
  }
}

/** The app_settings row of a run of failed checks: its value is when the run began (ms), its updated_at the last failure. */
export const UNREAD_SETTING = "call_check_unread";
/** An admin is told once the checks have failed in a row for this long. */
const UNREAD_ALERT_MINUTES = 15;
/** With no check at all for this long, the next failure begins another run. */
const UNREAD_GAP_MINUTES = 20;
const DAY_MS = 24 * 3600_000;

/** What the last checks gave. Never throws: a fault here changes nothing for the call. */
export const noteCheck = (result: "read" | "unread"): Promise<void> => afterwards("result not recorded", () => recordCheck(result, writer()));

/** A failure is written by the site's connections, never by the one it is about. */
export async function recordCheck(result: "read" | "unread", write: Write): Promise<void> {
  if (result === "read") {
    await write(async (on) => on.delete(appSettings).where(eq(appSettings.key, UNREAD_SETTING)));
    return;
  }
  const [run] = (await db.execute(sql`
    INSERT INTO app_settings AS s (key, value, updated_at)
    SELECT ${UNREAD_SETTING}, (extract(epoch FROM now()) * 1000)::bigint::text, now() WHERE set_config('lock_timeout', '1000', true) IS NOT NULL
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
    body: `No call of these accounts has been placed since ${new Date(Number(run.since)).toISOString().slice(0, 16).replace("T", " ")} UTC: the check made before each one can't be read. Their contacts wait and are tried again turn after turn.\nCheck the server logs for "[call-check] failed".`,
    dedupMs: 7 * DAY_MS,
    severity: "warning",
  });
}

/** campaigns.call_window, a key of ours that no screen reads: the ids of its contacts set aside since the last accepted text. A change of the call hours from the dashboard writes the column anew, and the run with it. */
const WRONG_TEXTS = "wrongTexts";
/** This many contacts in a row: the fault is not theirs. */
const WRONG_TEXTS_LIMIT = 3;
const withoutWrongTexts = sql`${campaigns.callWindow} - ${WRONG_TEXTS}::text`;
/** For a campaign the app made, why it is paused is kept too (./campaign-window.ts). A reason already there stays. */
const pausedForTexts = sql`CASE WHEN ${isAppCampaignSql()} THEN jsonb_build_object('pausedBecause', 'call_text_wrong') ELSE '{}'::jsonb END || (${withoutWrongTexts})`;

function wrongTextsOf(callWindow: unknown): string[] {
  const ids = (callWindow as Record<string, unknown> | null)?.[WRONG_TEXTS];
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}

/**
 * Ends a contact whose call is refused as 'failed', final: no turn takes it
 * again. Before the call (`placed` false, still 'claimed') no attempt counts;
 * once the call is placed (still 'calling') the attempt does. Any other one is
 * left as it is: the second time changes nothing.
 *
 * An agent's fault pauses the campaign. A contact's own counts in the run of
 * wrong texts, and the third in a row pauses the campaign: those whose call
 * was not placed then wait again, behind the others. Locks: the account, the
 * campaign, the contact, as everywhere.
 */
async function endRefused(accountId: string, campaignId: string, contactId: string, refusal: TextRefusal, placed: boolean): Promise<void> {
  const done = await onOwnConnection(async (tx) => {
    const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, accountId)).for("key share");
    if (!account) return null;
    const own = and(eq(campaigns.id, campaignId), eq(campaigns.userId, account.id));
    const [campaign] = await tx.select({ status: campaigns.status, callWindow: campaigns.callWindow }).from(campaigns).where(own).for("no key update");
    if (!campaign) return null;
    const [ended] = await tx
      .update(campaignContacts)
      .set({
        status: "failed",
        claimedAt: null,
        nextAttemptAt: null,
        ...(placed
          ? { callState: "ended", callStateAt: sql`now()` }
          : { callState: "", callStateAt: null, attempts: sql`greatest(${campaignContacts.attempts} - 1, 0)` }),
      })
      .where(and(eq(campaignContacts.id, contactId), eq(campaignContacts.campaignId, campaignId), eq(campaignContacts.status, placed ? "calling" : "claimed")))
      .returning({ vars: campaignContacts.vars });
    if (!ended) return null;
    const pause = { updatedAt: sql`now()`, ...(campaign.status === "running" ? { status: "paused" } : {}) };
    const running = campaign.status === "running";
    if (refusal !== "contact_text") {
      await tx.update(campaigns).set(pause).where(own);
      return { paused: running ? refusal : null };
    }
    if (isTestContact(ended.vars)) return { paused: null };
    const wrong = [...new Set([...wrongTextsOf(campaign.callWindow), contactId])];
    if (wrong.length < WRONG_TEXTS_LIMIT) {
      await tx
        .update(campaigns)
        .set({ callWindow: sql`${campaigns.callWindow} || jsonb_build_object(${WRONG_TEXTS}::text, ${JSON.stringify(wrong)}::jsonb)` })
        .where(own);
      return { paused: null };
    }
    const live = running || campaign.status === "paused";
    await tx.update(campaigns).set({ ...pause, callWindow: live ? pausedForTexts : withoutWrongTexts }).where(own);
    // A call state = a placed call.
    await tx
      .update(campaignContacts)
      .set({ status: "queued", nextAttemptAt: afterTheOthersSql() })
      .where(
        and(
          eq(campaignContacts.campaignId, campaignId),
          inArray(campaignContacts.id, wrong),
          eq(campaignContacts.status, "failed"),
          eq(campaignContacts.callState, ""),
        ),
      );
    return { paused: running ? ("call_text_wrong" as const) : null };
  });
  if (!done) return;
  await logEvent({
    source: "web",
    event: placed ? "campaign_call_refused" : "campaign_dial_skipped",
    message: `${placed ? "Call refused" : "Not dialled"}: ${refusal}`,
    userId: accountId,
    metadata: { campaignId, contactId, reason: refusal },
  });
  if (!done.paused) return;
  await logPause(accountId, campaignId, done.paused);
  if (done.paused !== "call_text_wrong") return;
  // Told at any hour: nothing repeats it, the campaign no longer runs.
  await alertAdmins({
    key: `call_text_wrong:${campaignId}`,
    subject: "Call centres: a campaign was paused, its calls' texts are wrong",
    body: `Campaign ${campaignId}: the calls of ${WRONG_TEXTS_LIMIT} contacts in a row would not open as they should. The campaign is paused. Check its agent, then the columns of its contact file.`,
    dedupMs: DAY_MS,
  });
}

/** Before the call: this contact's own text is wrong. */
export const setAside = (accountId: string, campaignId: string, contactId: string) => endRefused(accountId, campaignId, contactId, "contact_text", false);

/**
 * The texts a call is served, once placed. false = not served, whatever
 * becomes of the writes. A contact no longer 'calling' was refused before, or
 * its call is over.
 */
export async function mayServe(call: CampaignCallInput & { contact: { id: string; campaignId: string; status: string } }, texts: CallTexts): Promise<boolean> {
  const { campaign, agent, contact } = call;
  if (contact.campaignId !== campaign.id || contact.status !== "calling") return false;
  const refusal = agentRefusal(call) ?? (agent && opensRight(agent, texts) ? null : "contact_text");
  if (!refusal) return true;
  await afterwards(`refused call not recorded (contact ${contact.id})`, () => endRefused(campaign.userId, campaign.id, contact.id, refusal, true));
  return false;
}

/** Pauses a running campaign. The reason is in the event, where the live view of a campaign reads its other reasons. */
export async function pauseCampaign(accountId: string, campaignId: string, reason: AgentRefusal): Promise<void> {
  const paused = await onOwnConnection((tx) =>
    tx
      .update(campaigns)
      .set({ status: "paused", updatedAt: sql`now()` })
      .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, accountId), eq(campaigns.status, "running")))
      .returning({ id: campaigns.id }),
  );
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
 * being dialled or in progress; any other agent is always deleted. A claim
 * older than 10 minutes (lib/campaigns/claim.ts) or a call longer than any can
 * be (lib/campaigns/release.ts) no longer counts.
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
