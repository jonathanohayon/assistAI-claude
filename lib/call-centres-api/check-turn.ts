// The checks of one turn of the dispatcher, for the call-centres app's
// contacts: how long they may take together, and what follows each.
// SERVER-ONLY.

import { and, eq, inArray, sql } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { afterTheOthersSql, untriedAfterTheOthersSql, untriedWithItsCampaignSql, type CampaignJob } from "@/lib/campaigns/claim";
import { campaignCalls, campaignContacts, campaigns, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

import { afterwards, TURN_MS } from "./check-limits";
import { markIfAllowed, recordCheck, pauseCampaign, setAside, type DialRefusal } from "./dial-check";
import { onOwnConnection, Unreached, writer, type Write } from "./own-connection";
import { afterTurn, SLOW_CHECKS, SLOW_CHECKS_LIMIT } from "./slow-checks";

/** With this many timeouts in a row, the turn checks nobody else. */
const TIMEOUTS_IN_A_ROW = 2;
/** campaign_contacts.call_state of a contact set aside because its check kept timing out: it was never called for that. */
export const NOT_PLACED = "not_placed";

type Turn = { accountId: string; campaignId: string; timedOut: string[]; passed: string[]; toWrite: boolean };

/** The contacts a turn gives back. */
type Back = Record<"failed" | "withTheirCampaign" | "untried", string[]>;

export function checkTurn() {
  let spent = 0;
  let inARow = 0;
  let stopped = false;
  /** Our connection could not be opened: not asked for again in this turn. */
  let closed = false;
  let result: "read" | "unread" | null = null;
  /** Not tried. */
  const waiting: CampaignJob[] = [];
  /** Tried, their row not written yet. */
  const refused: string[] = [];
  const campaignsSeen = new Map<string, Turn>();
  const seen = (job: CampaignJob) => {
    const turn = campaignsSeen.get(job.campaignId) ?? { accountId: job.campaignUserId, campaignId: job.campaignId, timedOut: [], passed: [], toWrite: false };
    campaignsSeen.set(job.campaignId, turn);
    return turn;
  };

  return {
    /** true = the turn checks nobody else: this contact waits. */
    leaves(job: CampaignJob): boolean {
      if (!stopped && inARow < TIMEOUTS_IN_A_ROW && spent < TURN_MS) return false;
      waiting.push(job);
      return true;
    },

    /** true = `mark` was written, the call may be placed now. */
    async allows(job: CampaignJob, mark: Parameters<typeof markIfAllowed>[2]): Promise<boolean> {
      const start = performance.now();
      try {
        const checked = await markIfAllowed(job.campaignUserId, job.campaignId, mark, { running: true });
        if (checked.ok) {
          inARow = 0;
          result = "read";
          const turn = seen(job);
          turn.passed.push(job.contactId);
          turn.toWrite ||= checked.slowBefore;
          return checked.marked.length > 0;
        }
        if (checked.refusal === "unread" && (checked.why === "busy" || checked.why === "closed")) {
          // Nothing was tried, nothing counts against the contact.
          closed = checked.why === "closed";
          if (closed) result ??= "unread";
          stopped = true;
          waiting.push(job);
          return false;
        }
        if (checked.refusal !== "unread") {
          inARow = 0;
          result = "read";
        } else {
          result ??= "unread";
        }
        if (checked.refusal === "unread" && checked.why === "timeout") {
          inARow++;
          console.error(`[call-check] failed: timeout, not dialled (contact ${job.contactId})`);
          const turn = seen(job);
          turn.timedOut.push(job.contactId);
          turn.toWrite = true;
        } else {
          let written = false;
          await afterwards(`contact ${job.contactId} left claimed`, async () => {
            await holdBack(job, checked.refusal);
            written = true;
          });
          if (!written) refused.push(job.contactId);
        }
        return false;
      } finally {
        spent += performance.now() - start;
      }
    },

    /** Once the turn is over, or has failed. Never throws. */
    async end(): Promise<void> {
      const timedOut = (job: CampaignJob) => (campaignsSeen.get(job.campaignId)?.timedOut.length ?? 0) > 0;
      const back: Back = {
        failed: [...refused, ...[...campaignsSeen.values()].flatMap((turn) => turn.timedOut)],
        withTheirCampaign: waiting.filter(timedOut).map((job) => job.contactId),
        untried: waiting.filter((job) => !timedOut(job)).map((job) => job.contactId),
      };
      const ids = Object.values(back).flat();
      const told = result;
      if (!told && ids.length === 0) return;
      await afterwards("end of the turn", async (inTime) => {
        const write = writer(!closed);
        const written: string[] = await giveBack(back, ids, write).catch(() => []);
        inTime();
        if (told) await recordCheck(told, write).catch(() => console.error("[call-check] result not recorded"));
        for (const turn of campaignsSeen.values()) {
          inTime();
          if (!turn.toWrite) continue;
          await (closed ? Promise.reject(new Unreached("closed")) : countSlow(turn)).catch((e: unknown) => {
            closed ||= e instanceof Unreached;
            console.error(`[call-check] timeouts not counted (campaign ${turn.campaignId})`);
          });
        }
        inTime();
        // Once more for those not written the first time.
        const left = () => ids.filter((id) => !written.includes(id));
        written.push(...(await giveBack(back, left(), write)));
        const kept = left();
        if (kept.length > 0) console.error(`[call-check] not given back, held or marked without a call: ${kept.join(", ")}`);
      });
    },
  };
}

/**
 * Undoes the claim, the attempt given back, a row in use left as it is. They
 * go behind the others who wait, in the order that
 * lib/campaigns/dispatch.ts gives. Returns those of `ids` it could.
 */
async function giveBack({ untried, withTheirCampaign }: Back, ids: string[], write: Write): Promise<string[]> {
  if (ids.length === 0) return [];
  const back = await write(async (on) =>
    on
      .update(campaignContacts)
      .set({
        status: "queued",
        claimedAt: null,
        attempts: sql`greatest(${campaignContacts.attempts} - 1, 0)`,
        nextAttemptAt: sql`CASE WHEN ${inArray(campaignContacts.id, untried)} THEN ${untriedAfterTheOthersSql()}
          WHEN ${inArray(campaignContacts.id, withTheirCampaign)} THEN ${untriedWithItsCampaignSql()} ELSE ${afterTheOthersSql()} END`,
      })
      .where(
        inArray(
          campaignContacts.id,
          on
            .select({ id: campaignContacts.id })
            .from(campaignContacts)
            .where(and(inArray(campaignContacts.id, ids), eq(campaignContacts.status, "claimed")))
            .for("update", { skipLocked: true }),
        ),
      )
      .returning({ id: campaignContacts.id }),
  );
  return back.map((contact) => contact.id);
}

/**
 * A call the check refused. A campaign without a usable agent is paused, with
 * the reason, and the contact waits, its attempt given back; so does the
 * contact of a campaign paused meanwhile. A contact whose own text is wrong
 * is set aside. After a check that failed it waits behind the others. A
 * contact that stays 'claimed' is queued again by the claim after 10 minutes.
 */
async function holdBack(job: CampaignJob, refusal: DialRefusal | "unread"): Promise<void> {
  let retry = refusal === "unread";
  try {
    if (refusal === "contact_text") return await setAside(job.campaignUserId, job.campaignId, job.contactId);
    if (refusal === "no_app_agent" || refusal === "agent_not_up_to_date") await pauseCampaign(job.campaignUserId, job.campaignId, refusal);
  } catch {
    retry = true;
  }
  if (retry) console.error(`[call-check] failed, not dialled (contact ${job.contactId})`);
  await onOwnConnection((tx) =>
    tx
      .update(campaignContacts)
      .set({
        status: "queued",
        claimedAt: null,
        attempts: sql`greatest(${campaignContacts.attempts} - 1, 0)`,
        ...(retry ? { nextAttemptAt: afterTheOthersSql() } : {}),
      })
      .where(and(eq(campaignContacts.id, job.contactId), eq(campaignContacts.status, "claimed"))),
  );
}

/**
 * Writes a turn's timeouts in its campaign, under the campaign's lock: two
 * turns at once, or a change of the campaign, never undo each other's. A
 * contact that reached the limit ends as 'failed', NOT_PLACED, with the
 * attempts of the calls it did have.
 */
export async function countSlow({ accountId, campaignId, ...turn }: Omit<Turn, "toWrite">): Promise<void> {
  const ended = await onOwnConnection(async (tx) => {
    const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, accountId)).for("key share");
    const own = and(eq(campaigns.id, campaignId), eq(campaigns.userId, accountId));
    const [campaign] = account ? await tx.select({ callWindow: campaigns.callWindow }).from(campaigns).where(own).for("no key update") : [];
    if (!campaign) return [];
    const { list, setAside: over } = afterTurn(campaign.callWindow, turn);
    // One that can't be ended now keeps its count: the next time ends it.
    const free = over.length
      ? await tx
          .select({ id: campaignContacts.id })
          .from(campaignContacts)
          .where(and(inArray(campaignContacts.id, over), eq(campaignContacts.campaignId, campaignId), eq(campaignContacts.status, "queued")))
          .for("update", { skipLocked: true })
      : [];
    const ids = free.map((contact) => contact.id);
    if (ids.length > 0) {
      await tx
        .update(campaignContacts)
        .set({
          status: "failed",
          nextAttemptAt: null,
          callState: NOT_PLACED,
          callStateAt: sql`now()`,
          attempts: sql`(SELECT count(*) FROM ${campaignCalls} WHERE ${campaignCalls.contactId} = ${campaignContacts.id})::int`,
        })
        .where(inArray(campaignContacts.id, ids));
    }
    const left = list.filter(([id]) => !ids.includes(id));
    await tx
      .update(campaigns)
      .set({
        callWindow: left.length
          ? sql`${campaigns.callWindow} || jsonb_build_object(${SLOW_CHECKS}::text, ${JSON.stringify(left)}::jsonb)`
          : sql`${campaigns.callWindow} - ${SLOW_CHECKS}::text`,
      })
      .where(own);
    return ids;
  });
  if (ended.length === 0) return;
  for (const contactId of ended) {
    await logEvent({
      source: "web",
      event: "campaign_dial_skipped",
      message: "Not dialled: check_timeout",
      userId: accountId,
      metadata: { campaignId, contactId, reason: "check_timeout" },
    });
  }
  // Told at any hour: nothing repeats it.
  await alertAdmins({
    key: `call_check_timeout:${ended[0]}`,
    subject: "Call centres: a contact was set aside, the check before its call never ends",
    body: `Campaign ${campaignId}, contact(s) ${ended.join(", ")}: the check timed out ${SLOW_CHECKS_LIMIT} times while other contacts of the campaign passed. Check the server logs for "[call-check] failed". Until the campaign is started again, they are not called.`,
    dedupMs: 24 * 3600_000,
  });
}
