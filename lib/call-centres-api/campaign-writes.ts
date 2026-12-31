// What the call-centres app changes in its campaigns. SERVER-ONLY.
//
// Every write locks the account's row first, then the campaign: the order of
// every other write to a campaign. A lock not free in time ends the write with
// nothing changed. Nothing here starts a call.

import { eq, sql } from "drizzle-orm";

import { userIdOnSite } from "@/lib/auth/account-lookup";
import { DEFAULT_RETRY_RULES, type RetryRules } from "@/lib/campaigns/constants";
import { db } from "@/lib/db";
import { campaigns, users, type Campaign as Row } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

import { readAgentRow } from "./agent";
import { agentFromRow } from "./agent-row";
import { limitWaits } from "./check-limits";
import { changedSettings, checkCampaignInput, editRefusal, type CampaignRefusal } from "./campaign-input";
import { columnFields, goalOf, settingsOf, stateOf, type Campaign, type CampaignState } from "./campaign-row";
import { newWindow, withWindow, windowOf } from "./campaign-window";
import { campaignsFromRows, theCampaign } from "./campaigns";
import { CALL_CENTRES_SITE } from "./site";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Written<Refusal extends string> = { ok: true; campaign: Campaign } | { ok: false; code: Refusal };

/** Every write of a campaign of the app goes through here: its waits are limited. */
export const inTransaction = <T>(work: (tx: Tx) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await limitWaits(tx);
    return work(tx);
  });

/** False when the account is gone. The other writes of its campaigns then wait for `tx` to end. */
export async function lockAccount(tx: Tx, accountId: string): Promise<boolean> {
  const [account] = await tx.select({ id: users.id }).from(users).where(userIdOnSite(CALL_CENTRES_SITE, accountId)).for("no key update");
  return account !== undefined;
}
/** Asked after lockAccount. */
export async function lockCampaign(tx: Tx, accountId: string, id: string): Promise<Row | null> {
  const [row] = await tx.select().from(campaigns).where(theCampaign(accountId, id)).for("no key update");
  return row ?? null;
}

const written = async (accountId: string, row: Row) => ({ ok: true as const, campaign: (await campaignsFromRows(accountId, [row]))[0] });

/** What is tried again: nobody spoke. */
const retryRules = (tries: number): RetryRules => ({ ...DEFAULT_RETRY_RULES, maxAttempts: tries, retryOn: ["no_answer", "busy", "voicemail"] });

/**
 * Makes a campaign whose id is `requestId`. The same id again gives back the
 * campaign it made, as it now is, whatever is sent with it. An id used by
 * anything else is refused as one that is not valid.
 */
export async function createCampaign(
  accountId: string,
  requestId: string,
  input: Record<string, unknown>,
): Promise<Written<CampaignRefusal | "invalid_request" | "signed_out">> {
  const id = requestId.toLowerCase();
  const made = await inTransaction(async (tx) => {
    if (!(await lockAccount(tx, accountId))) return "signed_out";
    const [used] = await tx.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, id));
    if (used) return (await lockCampaign(tx, accountId, id)) ?? "invalid_request";

    const check = checkCampaignInput(input);
    if (!check.ok) return check.code;
    const { name, callingHours, tries, captureFields } = check.value;
    const agentRow = await readAgentRow(accountId, tx);
    const agent = agentRow && agentFromRow(agentRow);
    const { objective, successRule } = goalOf(agent);
    const [row] = await tx
      .insert(campaigns)
      .values({
        id,
        userId: accountId,
        agentId: agentRow?.id ?? null,
        name,
        objective,
        successCriteria: successRule,
        // None sent: it starts from the agent's.
        extractionSchema: columnFields(captureFields.length > 0 ? captureFields : (agent?.questions ?? [])),
        retryRules: retryRules(tries),
        callWindow: newWindow({ days: callingHours.days, windows: callingHours.windows }),
      })
      .onConflictDoNothing()
      .returning();
    // Another account took the id meanwhile.
    return row ?? "invalid_request";
  });
  return typeof made === "string" ? { ok: false, code: made } : written(accountId, made);
}

export async function updateCampaign(
  accountId: string,
  id: string,
  input: Record<string, unknown>,
): Promise<Written<CampaignRefusal | "not_found" | "pause_to_edit" | "not_editable" | "signed_out">> {
  const saved = await inTransaction(async (tx) => {
    if (!(await lockAccount(tx, accountId))) return "signed_out";
    const held = await lockCampaign(tx, accountId, id);
    if (!held) return "not_found";
    const state = stateOf(held);
    const check = checkCampaignInput(input, state === "finished" ? windowOf(held).hours : null);
    if (!check.ok) return check.code;
    const { name, callingHours, tries, captureFields } = check.value;
    const changed = changedSettings(check.value, settingsOf(held));
    const refusal = editRefusal(state, changed);
    if (refusal) return refusal;
    if (changed.size === 0) return held;
    // Only what changed is written: the rest stays as it was stored.
    const [row] = await tx
      .update(campaigns)
      .set({
        name,
        ...(changed.has("callingHours") ? { callWindow: withWindow(held, { hours: { days: callingHours.days, windows: callingHours.windows } }) } : {}),
        ...(changed.has("tries") ? { retryRules: { ...held.retryRules, maxAttempts: tries } } : {}),
        ...(changed.has("captureFields") ? { extractionSchema: columnFields(captureFields) } : {}),
        updatedAt: sql`now()`,
      })
      .where(theCampaign(accountId, id))
      .returning();
    return row;
  });
  return typeof saved === "string" ? { ok: false, code: saved } : written(accountId, saved);
}

/** Each action, and the state it is for. */
const ACTION_FROM = { start: "draft", resume: "paused", confirm: "running", pause: "running" } as const satisfies Record<string, CampaignState>;
export type CampaignAction = keyof typeof ACTION_FROM;
export const isCampaignAction = (v: unknown): v is CampaignAction => typeof v === "string" && Object.hasOwn(ACTION_FROM, v);

/** The only action that writes. */
export async function changeCampaignState(
  accountId: string,
  id: string,
  action: CampaignAction,
): Promise<Written<"not_found" | "invalid_transition" | "activation_needed" | "signed_out">> {
  const paused = await inTransaction(async (tx) => {
    if (!(await lockAccount(tx, accountId))) return "signed_out";
    const held = await lockCampaign(tx, accountId, id);
    if (!held) return "not_found";
    if (stateOf(held) !== ACTION_FROM[action]) return "invalid_transition";
    if (action !== "pause") return "activation_needed";
    const [row] = await tx.update(campaigns).set({ status: "paused", updatedAt: sql`now()` }).where(theCampaign(accountId, id)).returning();
    return row;
  });
  if (typeof paused === "string") return { ok: false, code: paused };
  await logEvent({
    source: "web",
    event: "campaign_pause",
    message: "Campaign paused",
    userId: accountId,
    metadata: { campaignId: id.toLowerCase(), action: "pause", status: "paused" },
  });
  return written(accountId, paused);
}
