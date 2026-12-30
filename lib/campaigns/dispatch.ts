// Boucle de dispatch — SERVER-ONLY. Réclame les contacts dus puis compose
// chaque appel. Appelée par le cron (/api/cron/campaign-dispatch) et au
// démarrage d'une campagne (route status). Idempotent et borné par `limit`.

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { appSettings, campaignContacts } from "@/lib/db/schema";
import { dialWhileAccountExists, markIfAllowed, pauseCampaign, type DialRefusal as AgentDialRefusal } from "@/lib/call-centres-api/dial-check";
import { CALL_CENTRES_SITE } from "@/lib/call-centres-api/site";
import { claimCampaignJobs, claimSkipped, type CampaignJob } from "@/lib/campaigns/claim";
import { inCallHoursSql, unusableTimezoneSql } from "@/lib/campaigns/call-hours";
import { dialContact } from "@/lib/campaigns/dial";
import { isDialOutcomeUnknown } from "@/lib/campaigns/dial-outcome";
import { dialCallerId } from "@/lib/campaigns/from-number";
import { dispatchMode, type DryRunCounts } from "@/lib/campaigns/dispatch-mode";
import type { SalesTrialRefusal } from "@/lib/campaigns/sales-trial-cap";
import { salesTrialGate } from "@/lib/campaigns/sales-trial-gate";
import { expiredGraceRefused, SUBSCRIPTION_EXPIRED } from "@/lib/expired-grace-gate";
import {
  campaignBlockers,
  DISPATCH_TICK_KEY,
  mergeDryStartTick,
  type CallWindow,
  type DispatchTick,
} from "@/lib/campaigns/live";
import { logEvent } from "@/lib/logger";
import { setSetting } from "@/lib/settings";

export interface DispatchResult {
  claimed: number;
  dialed: number;
  failed: number;
  /**
   * Present only on a turn yielded to another dispatcher that was claiming at
   * the same instant (lib/campaigns/claim.ts): nothing claimed, nothing
   * dialled, no tick recorded. The contacts wait for the next turn.
   */
  skipped?: "claim_busy";
}

/** Off / dry results (on returns exactly the DispatchResult as before). */
export type GatedDispatchResult =
  | (DispatchResult & { mode: "off"; reason: string })
  | (DispatchResult & { mode: "dry"; reason: string; wouldDial: DryRunCounts });

export interface DispatchDeps {
  claim: typeof claimCampaignJobs;
  dial: typeof dialContact;
  env: Record<string, string | undefined>;
  /** P3: the sales trial cap (null = dial as before). */
  salesTrialGate: (userId: string) => Promise<SalesTrialRefusal | null>;
  /** true = the account is expired past its grace (lib/expired-grace.ts): dial nothing. */
  expiredGate: (userId: string) => Promise<boolean>;
}
const DEFAULT_DEPS: DispatchDeps = {
  claim: claimCampaignJobs,
  dial: dialContact,
  env: process.env,
  salesTrialGate: (userId) => salesTrialGate(userId),
  expiredGate: (userId) => expiredGraceRefused(userId),
};

/** Why a claimed contact is not dialled: the sales trial cap, or an expired subscription past its grace. */
export type DialRefusal = SalesTrialRefusal | typeof SUBSCRIPTION_EXPIRED;

/**
 * A dial that fails ON OUR SIDE (the dialer throws: the trunk refuses the
 * number, LiveKit is down...). The contact is tried at most
 * DIAL_FAILURE_MAX_ATTEMPTS times in all, waiting longer after each failure
 * (5 minutes, then 10), then it stops as 'failed'. Without this it was queued
 * again with no delay and no limit: dialled at every cron tick, for ever.
 *
 * Independent of the campaign's own retry rules (retryRules, applied in
 * /api/agent/campaign-result): those are about the CALLED PERSON (no answer,
 * busy, voicemail) and only run for a call that produced a result. Both count
 * on the same `attempts` column, which the claim increments.
 */
export const DIAL_FAILURE_MAX_ATTEMPTS = 3;
export const DIAL_FAILURE_BACKOFF_STEP_MINUTES = 5;

/**
 * Pure: minutes to wait before the next try after a failed dial, given the
 * contact's attempts so far (the failed one included); null = no next try,
 * the contact becomes 'failed'. requeue() applies the same rule in SQL.
 */
export function dialFailureBackoffMinutes(attempts: number): number | null {
  const n = Math.max(Math.trunc(attempts) || 0, 1);
  return n < DIAL_FAILURE_MAX_ATTEMPTS ? DIAL_FAILURE_BACKOFF_STEP_MINUTES * n : null;
}

async function requeue(contactId: string, marked: boolean): Promise<void> {
  // Reached ONLY when no call was placed for certain. A dial whose outcome is
  // unknown (lib/campaigns/dial-outcome.ts) never comes here: the loop leaves
  // that contact 'calling', it is neither queued again nor ended by this rule
  // (the worker's result ends it, or the release of stuck calls,
  // lib/campaigns/release.ts, when no result ever comes).
  // ONE statement, decided on the row's own attempts (already incremented by
  // the claim): no read-then-write. Below the maximum → queued, due after the
  // backoff; at the maximum → 'failed', a final status that a relaunch of the
  // campaign knows how to queue again (the status route).
  // Only the row THIS dispatcher left is written: still 'claimed' when the
  // mark did not happen (`marked` false), still 'calling' / 'dialing' when it
  // did. A row something else changed meanwhile (a result arrived, a call
  // state came in, a relaunch, the release) is left exactly as it is.
  const retry = sql`${campaignContacts.attempts} < ${DIAL_FAILURE_MAX_ATTEMPTS}::int`;
  await db
    .update(campaignContacts)
    .set({
      status: sql`CASE WHEN ${retry} THEN 'queued' ELSE 'failed' END`,
      claimedAt: null,
      nextAttemptAt: sql`CASE WHEN ${retry}
        THEN now() + (${DIAL_FAILURE_BACKOFF_STEP_MINUTES}::int * greatest(${campaignContacts.attempts}, 1)) * interval '1 minute'
        ELSE NULL END`,
      callState: "",
      callStateAt: null,
    })
    .where(
      and(
        eq(campaignContacts.id, contactId),
        marked
          ? and(eq(campaignContacts.status, "calling"), eq(campaignContacts.callState, "dialing"))
          : eq(campaignContacts.status, "claimed"),
      ),
    );
}

/**
 * A dial refused by the sales trial cap: the claim is undone (queued again,
 * the attempt the claim counted given back), so the contact simply waits.
 * Only a row still 'claimed': one something else changed since the claim is
 * left as it is, its attempt not given back. `waitMinutes`: not before then.
 */
async function unclaim(contactId: string, waitMinutes = 0): Promise<void> {
  await db
    .update(campaignContacts)
    .set({
      status: "queued",
      claimedAt: null,
      attempts: sql`greatest(${campaignContacts.attempts} - 1, 0)`,
      ...(waitMinutes ? { nextAttemptAt: sql`now() + make_interval(mins => ${waitMinutes}::int)` } : {}),
    })
    .where(and(eq(campaignContacts.id, contactId), eq(campaignContacts.status, "claimed")));
}

/**
 * A contact the campaign can't call as its data stands: 'skipped', no attempt
 * counted. A final status, so no turn takes it again; the campaign goes on and
 * can end. A relaunch queues it again, and it is checked again.
 */
async function setAside(job: CampaignJob, reason: string): Promise<void> {
  const aside = await db
    .update(campaignContacts)
    .set({ status: "skipped", claimedAt: null, nextAttemptAt: null, attempts: sql`greatest(${campaignContacts.attempts} - 1, 0)` })
    .where(and(eq(campaignContacts.id, job.contactId), eq(campaignContacts.status, "claimed")))
    .returning({ id: campaignContacts.id });
  if (aside.length === 0) return;
  await logEvent({
    source: "web",
    event: "campaign_dial_skipped",
    message: `Not dialled: ${reason}`,
    userId: job.campaignUserId,
    metadata: { campaignId: job.campaignId, contactId: job.contactId, reason },
  });
}

/**
 * A call the call-centres app's check refused. A campaign without a usable
 * agent is paused, with the reason, and the contact waits, its attempt given
 * back; a contact whose own text is wrong is set aside; a check that could not
 * be read is made again a few minutes later. Never throws: a contact that
 * stays 'claimed' is queued again by the claim after 10 minutes, and the other
 * accounts' calls of this turn go on.
 */
async function holdBack(job: CampaignJob, refusal: AgentDialRefusal | "unread"): Promise<void> {
  let retry = refusal === "unread";
  try {
    if (refusal === "contact_text") return await setAside(job, refusal);
    if (refusal === "no_app_agent" || refusal === "agent_not_up_to_date") await pauseCampaign(job.campaignUserId, job.campaignId, refusal);
  } catch {
    retry = true;
  }
  if (retry) console.error(`[call-check] failed, not dialled (contact ${job.contactId})`);
  await unclaim(job.contactId, retry ? DIAL_FAILURE_BACKOFF_STEP_MINUTES : 0).catch((e) =>
    console.error(`[call-check] contact ${job.contactId} left claimed:`, e instanceof Error ? e.name : "unknown"),
  );
}

export async function dispatchDueJobs(
  limit: number,
  source: DispatchTick["source"] = "cron",
  deps: Partial<DispatchDeps> = {},
  /** A campaign start: only that campaign. Omitted (cron) = every running campaign. */
  scope: { campaignId?: string } = {},
): Promise<DispatchResult | GatedDispatchResult> {
  const d = { ...DEFAULT_DEPS, ...deps };
  // CAMPAIGN_DISPATCH (lib/campaigns/dispatch-mode.ts): in off and dry THIS
  // FUNCTION claims, reaps, changes and dials NOTHING. Off: it writes nothing
  // at all; dry: it writes only the global last tick (mode "dry" + counts), so
  // the console sees it ran. The cron route's release pass
  // (lib/campaigns/release.ts), which runs before this function, writes
  // nothing in off and dry either (it only counts, in one log line); it
  // releases stuck contacts and completes finished campaigns only when the
  // mode is "on". A campaign start calls this function alone: no release there.
  const mode = dispatchMode(d.env);
  if (mode === "off") {
    return { claimed: 0, dialed: 0, failed: 0, mode, reason: "CAMPAIGN_DISPATCH is off" };
  }
  await logHeldByTimezone(scope.campaignId);
  if (mode === "dry") {
    const counted = await dryRunCounts(limit, scope.campaignId);
    // byCampaign (every tenant's campaign ids) goes to the stored tick only;
    // the returned result and the log keep the global counts, as before.
    const { byCampaign, ...wouldDial } = counted;
    console.log(`[dispatch] dry run (${source}): ${JSON.stringify(wouldDial)}`);
    // Observability must never break the dry run.
    try {
      await recordDryTick(source, { ...wouldDial, byCampaign }, scope.campaignId);
    } catch (e) {
      console.error("[dispatch] dry tick logging failed", e);
    }
    return { claimed: 0, dialed: 0, failed: 0, mode, reason: "CAMPAIGN_DISPATCH is dry: nothing claimed or dialled", wouldDial };
  }
  const jobs = await d.claim(limit, scope);
  // Another dispatcher holds the claim (one at a time): this turn is yielded.
  // Nothing was read or changed, so nothing is dialled and NO tick is
  // recorded: the dispatcher that holds the claim records this instant's
  // tick, and a "claimed 0" written here could land over it. A campaign
  // start that yields leaves its first calls to the next cron tick.
  if (claimSkipped(jobs)) {
    console.log(`[dispatch] turn yielded (${source}): another dispatcher is claiming`);
    return { claimed: 0, dialed: 0, failed: 0, skipped: "claim_busy" };
  }
  let dialed = 0;
  let failed = 0;
  const perCampaign = new Map<string, DispatchResult>();
  const bump = (id: string, k: keyof DispatchResult) => {
    const r = perCampaign.get(id) ?? { claimed: 0, dialed: 0, failed: 0 };
    r[k]++;
    perCampaign.set(id, r);
  };

  // P3 sales trial cap, once per account per tick. An account with no
  // sales trial row (paid, grandfathered) is never refused: unchanged.
  // Before it, the expired-subscription gate (lib/expired-grace.ts): an
  // expired account past its grace dials nothing (within the grace: as before).
  const trialRefusals = new Map<string, DialRefusal | null>();
  const trialLogged = new Set<string>();

  for (const job of jobs) {
    bump(job.campaignId, "claimed");
    if (!trialRefusals.has(job.userId)) {
      trialRefusals.set(job.userId, (await d.expiredGate(job.userId)) ? SUBSCRIPTION_EXPIRED : await d.salesTrialGate(job.userId));
    }
    const refusal = trialRefusals.get(job.userId) ?? null;
    if (refusal) {
      await unclaim(job.contactId);
      // One event per account per tick; no PII (ids and the reason only).
      if (!trialLogged.has(job.userId)) {
        trialLogged.add(job.userId);
        await logEvent({
          source: "web",
          event: "campaign_dial_skipped",
          message: `Not dialled: ${refusal}`,
          userId: job.userId,
          metadata: { campaignId: job.campaignId, contactId: job.contactId, reason: refusal },
        });
      }
      continue;
    }
    // Format parsé par le worker (detectOrigin) pour reconnaître l'appel
    // comme campagne dès l'entrée, sans dépendre de la metadata SIP/job :
    //   campaign__<campaignId>__<contactId>__<attempts>
    const roomName = `campaign__${job.campaignId}__${job.contactId}__${job.attempts}`;
    // The stored caller id, re-checked now (a number released since the
    // campaign was saved) against the CAMPAIGN's owner, never the contact's
    // account: not owned or a failing check → the default caller id, never
    // the unchecked number (lib/campaigns/from-number.ts).
    const callerId = await dialCallerId({ userId: job.campaignUserId, campaignId: job.campaignId, fromNumber: job.fromNumber });
    // true once the mark below returned this contact's row.
    let marked = false;
    try {
      // The durable mark comes BEFORE the call: once a call is placed, nothing
      // below may put the contact back in the queue (it would be dialled
      // twice). Only a row still 'claimed' is marked: a row another writer
      // changed since the claim is left alone and not dialled. The terminal
      // status comes later from /api/agent/campaign-result (or, when no
      // result ever comes, from the release of stuck calls,
      // lib/campaigns/release.ts), and nothing here writes the row after a
      // placed call, so a fast result is never overwritten.
      // KNOWN CASE, safe direction, not handled: the mark COMMITS but its
      // reply is lost (the connection drops after the UPDATE). The mark then
      // throws, `marked` is still false, and requeue(…, false) writes nothing
      // because the row is no longer 'claimed'. No call was placed; the
      // contact stays 'calling' / 'dialing' and holds its line until the
      // release of stuck calls ends it as 'failed' 90 minutes later. It is
      // never dialled twice. Not covered by a test: the mark has no seam to
      // make it throw after its commit.
      const mark = (x: Pick<typeof db, "update">) =>
        x
          .update(campaignContacts)
          .set({ status: "calling", callState: "dialing", callStateAt: sql`now()` })
          .where(and(eq(campaignContacts.id, job.contactId), eq(campaignContacts.status, "claimed")))
          .returning({ contactName: campaignContacts.contactName, phoneNumber: campaignContacts.phoneNumber, vars: campaignContacts.vars });
      const dial = async () =>
        await d.dial({
          phoneNumber: job.phoneNumber,
          fromNumber: callerId,
          roomName,
          campaignId: job.campaignId,
          contactId: job.contactId,
          userId: job.userId,
        });
      if (job.site === CALL_CENTRES_SITE) {
        // Its agent is read in the mark's transaction (lib/call-centres-api/dial-check.ts).
        const checked = await markIfAllowed(job.campaignUserId, job.campaignId, mark);
        if (!checked.ok) {
          await holdBack(job, checked.refusal);
          continue;
        }
        if (checked.marked.length === 0) continue;
        marked = true;
        if ((await dialWhileAccountExists(job.campaignUserId, dial)) === null) continue;
      } else {
        const markedRows = await mark(db);
        if (markedRows.length === 0) continue;
        marked = true;
        await dial();
      }
    } catch (e) {
      failed++;
      bump(job.campaignId, "failed");
      if (isDialOutcomeUnknown(e)) {
        // The request that places the call was sent and no clear refusal came
        // back (timeout, lost connection, server error): the phone may be
        // ringing. The contact is NOT put back in the queue, it would be
        // called twice. It stays 'calling'; a result from the worker ends it
        // if the call exists, else the release of stuck calls ends it as
        // 'failed' (lib/campaigns/release.ts, 90 minutes later).
        await logEvent({
          source: "web",
          event: "campaign_dial_failed",
          level: "error",
          message: `Dial outcome unknown (contact ${job.contactId}), not queued again: ${
            e instanceof Error ? e.message : "unknown"
          }`,
          userId: job.userId,
          metadata: { campaignId: job.campaignId, contactId: job.contactId, outcome: "unknown" },
        });
        continue;
      }
      // NO call was placed (the mark threw, the dial failed before its
      // request, or the request was clearly refused): the one case that puts
      // the contact back in the queue, and only while the row is still as
      // this dispatcher left it (requeue's own guard).
      await requeue(job.contactId, marked);
      await logEvent({
        source: "web",
        event: "campaign_dial_failed",
        level: "error",
        message: `Échec de composition (contact ${job.contactId}) : ${
          e instanceof Error ? e.message : "unknown"
        }`,
        userId: job.userId,
        metadata: { campaignId: job.campaignId, contactId: job.contactId },
      });
      continue;
    }
    // The call is placed. Nothing from here on reaches the catch above.
    dialed++;
    bump(job.campaignId, "dialed");
    try {
      await logEvent({
        source: "web",
        event: "campaign_dial",
        message: `Dialling contact ${job.contactId} (attempt ${job.attempts})`,
        userId: job.userId,
        metadata: { campaignId: job.campaignId, contactId: job.contactId, attempt: job.attempts },
      });
    } catch (e) {
      // logEvent swallows its own insert failures (lib/logger.ts); this covers
      // the rest, so a log problem never undoes or hides a placed call.
      console.error("[dispatch] campaign_dial logging failed", e instanceof Error ? e.name : "unknown");
    }
  }

  // Observability must never break dialling.
  try {
    await recordTick({ source, claimed: jobs.length, dialed, failed }, perCampaign);
  } catch (e) {
    console.error("[dispatch] tick logging failed", e);
  }

  return { claimed: jobs.length, dialed, failed };
}

/**
 * Running campaigns never dialled because their timezone is unusable: one
 * server log line, on every tick, with the reason and the campaign ids. No
 * name, number or zone text. Read-only; never breaks the dispatch.
 */
async function logHeldByTimezone(campaignId?: string): Promise<void> {
  try {
    const rows = await db.execute(sql`
      SELECT c.id FROM campaigns c
      WHERE c.status = 'running' AND ${unusableTimezoneSql()}
        ${campaignId ? sql`AND c.id = ${campaignId}::uuid` : sql``}
      ORDER BY c.created_at
      LIMIT 50
    `);
    const list = (Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? []) as Array<{ id: string }>;
    if (list.length === 0) return;
    console.warn(`[dispatch] campaigns held back: ${JSON.stringify({ reason: "invalid_timezone", campaigns: list.map((r) => r.id) })}`);
  } catch (e) {
    console.error("[dispatch] timezone check failed", e instanceof Error ? e.name : "unknown");
  }
}

/**
 * Dry run: what claimCampaignJobs WOULD pick now — the same conditions
 * (running campaign, queued, backoff due, call hours in the campaign's
 * timezone, per-campaign concurrency, `limit`), READ-ONLY (no FOR UPDATE, no
 * reap). Counts only.
 */
async function dryRunCounts(limit: number, campaignId?: string): Promise<DryRunCounts> {
  const n = Math.min(Math.max(Math.trunc(limit) || 1, 1), 50);
  const rows = await db.execute(sql`
    SELECT c.id,
      GREATEST(c.concurrency - (SELECT count(*) FROM campaign_contacts x
        WHERE x.campaign_id = c.id AND x.status IN ('claimed', 'calling')), 0)::int AS free_slots,
      (${inCallHoursSql()}) AS in_hours,
      (SELECT count(*) FROM campaign_contacts cc
        WHERE cc.campaign_id = c.id AND cc.status = 'queued'
          AND (cc.next_attempt_at IS NULL OR cc.next_attempt_at <= now()))::int AS due
    FROM campaigns c
    WHERE c.status = 'running' ${campaignId ? sql`AND c.id = ${campaignId}::uuid` : sql``}
    ORDER BY c.created_at
  `);
  const list = (Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? []) as Array<Record<string, unknown>>;
  return dryRunTotals(
    list.map((r) => ({ id: String(r.id), due: Number(r.due ?? 0), freeSlots: Number(r.free_slots ?? 0), inHours: r.in_hours === true })),
    n,
  );
}

/**
 * Pure: per running campaign → the totals, by claimCampaignJobs' OWN rule
 * (so dry = what on would dial): in call hours, at most the campaign's free
 * slots (concurrency − in flight), then the global `limit`.
 */
export function dryRunTotals(
  campaigns: Array<{ id: string; due: number; freeSlots: number; inHours: boolean }>,
  limit: number,
): DryRunCounts {
  let left = limit;
  const out: DryRunCounts = { campaignsDue: 0, contactsDue: 0, skippedCallHours: 0, skippedConcurrency: 0, byCampaign: {} };
  const by = out.byCampaign!;
  for (const c of campaigns) {
    if (!c.due) continue;
    if (!c.inHours) {
      out.skippedCallHours += c.due;
      by[c.id] = { due: 0, heldByHours: c.due, heldByConcurrency: 0 };
      continue;
    }
    const heldByConcurrency = Math.max(0, c.due - c.freeSlots);
    out.skippedConcurrency += heldByConcurrency;
    const take = Math.min(c.due, Math.max(0, c.freeSlots), left);
    if (take > 0) {
      out.campaignsDue++;
      out.contactsDue += take;
      left -= take;
    }
    by[c.id] = { due: Math.max(0, take), heldByHours: 0, heldByConcurrency };
  }
  return out;
}

/**
 * One `dispatch_tick` event per running campaign (with the reasons it was not
 * dialled) + the global last tick in app_settings, so the live console can
 * answer "is the dispatcher running at all?" and "why isn't it dialling?".
 */
async function recordTick(
  totals: Omit<DispatchTick, "at" | "runningCampaigns">,
  perCampaign: Map<string, DispatchResult>,
): Promise<void> {
  const now = new Date();
  const rows = await db.execute(sql`
    SELECT c.id, c.user_id, c.status, c.call_window, c.concurrency,
      (SELECT count(*) FROM campaign_contacts x
        WHERE x.campaign_id = c.id AND x.status IN ('claimed', 'calling'))::int AS in_flight,
      (SELECT count(*) FROM campaign_contacts x
        WHERE x.campaign_id = c.id AND x.status = 'queued'
          AND (x.next_attempt_at IS NULL OR x.next_attempt_at <= now()))::int AS due_queued
    FROM campaigns c
    WHERE c.status = 'running'
  `);
  const list = (Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? []) as Array<
    Record<string, unknown>
  >;

  for (const r of list) {
    const id = String(r.id);
    const mine = perCampaign.get(id) ?? { claimed: 0, dialed: 0, failed: 0 };
    const reasons = campaignBlockers(
      {
        status: String(r.status),
        callWindow: r.call_window as CallWindow,
        concurrency: Number(r.concurrency ?? 0),
        inFlight: Number(r.in_flight ?? 0),
        dueQueued: Number(r.due_queued ?? 0),
      },
      now,
    );
    await logEvent({
      source: "web",
      event: "dispatch_tick",
      message:
        mine.dialed > 0
          ? `Dispatcher (${totals.source}): dialled ${mine.dialed}, failed ${mine.failed}`
          : `Dispatcher (${totals.source}): nothing dialled${reasons.length ? ` (${reasons.join(", ")})` : ""}`,
      userId: String(r.user_id),
      metadata: {
        campaignId: id,
        source: totals.source,
        ...mine,
        skipped: reasons,
        inFlight: Number(r.in_flight ?? 0),
        dueQueued: Number(r.due_queued ?? 0),
      },
    });
  }

  const tick: DispatchTick = { at: now.toISOString(), ...totals, mode: "on", runningCampaigns: list.length };
  await setSetting(DISPATCH_TICK_KEY, JSON.stringify(tick));
}

/**
 * Dry run's tick: the same global key, mode "dry", nothing claimed or dialled,
 * and the would-dial COUNTS (no number, name or campaign title; campaign ids
 * only as byCampaign keys). No per-campaign event: dry writes nothing but
 * this one setting (the cron route's release pass, which runs before the
 * dispatch, only counts in dry: lib/campaigns/release.ts). The row covers
 * EVERY tenant: readers scope it (tickForViewer).
 * A start scoped to one campaign MERGES its entry into the stored tick
 * (mergeDryStartTick) instead of overwriting the other campaigns' entries.
 */
async function recordDryTick(
  source: DispatchTick["source"],
  wouldDial: DryRunCounts,
  campaignId?: string,
): Promise<void> {
  const rows = await db.execute(sql`SELECT count(*)::int AS n FROM campaigns WHERE status = 'running'`);
  const list = (Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? []) as Array<Record<string, unknown>>;
  const tick: DispatchTick = {
    at: new Date().toISOString(),
    source,
    mode: "dry",
    claimed: 0,
    dialed: 0,
    failed: 0,
    runningCampaigns: Number(list[0]?.n ?? 0),
    wouldDial: {
      campaignsDue: wouldDial.campaignsDue,
      contactsDue: wouldDial.contactsDue,
      skippedCallHours: wouldDial.skippedCallHours,
      skippedConcurrency: wouldDial.skippedConcurrency,
      byCampaign: wouldDial.byCampaign ?? {},
    },
  };
  if (source === "start" && campaignId) await mergeStartTick(campaignId, tick);
  else await setSetting(DISPATCH_TICK_KEY, JSON.stringify(tick));
}

/**
 * The start's read-modify-write, atomic against a concurrent cron tick: ONE
 * transaction that locks the tick row (SELECT ... FOR UPDATE), merges and
 * writes. A cron tick's upsert (setSetting, ON CONFLICT DO UPDATE) takes the
 * same row lock, so the two serialize:
 *   - cron first: the start's FOR UPDATE waits, then reads the cron's tick
 *     (READ COMMITTED re-reads the latest row) and merges only its entry;
 *   - start first: the cron waits, then replaces the whole tick (fresher).
 * No row yet: INSERT ... ON CONFLICT DO NOTHING; if a cron inserted it in
 * between, nothing is inserted and the loop locks and merges into that row.
 */
async function mergeStartTick(campaignId: string, fresh: DispatchTick): Promise<void> {
  await db.transaction(async (tx) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const [row] = await tx
        .select({ value: appSettings.value })
        .from(appSettings)
        .where(eq(appSettings.key, DISPATCH_TICK_KEY))
        .for("update");
      const merged = JSON.stringify(mergeDryStartTick(row?.value ?? null, campaignId, fresh));
      if (row) {
        await tx.update(appSettings).set({ value: merged, updatedAt: new Date() }).where(eq(appSettings.key, DISPATCH_TICK_KEY));
        return;
      }
      const inserted = await tx
        .insert(appSettings)
        .values({ key: DISPATCH_TICK_KEY, value: merged, updatedAt: new Date() })
        .onConflictDoNothing()
        .returning({ key: appSettings.key });
      if (inserted.length) return;
      // A concurrent writer created the row: lock it and merge (next pass).
    }
    throw new Error("dry start tick: the tick row vanished during the merge");
  });
}

// Compose UN appel hors file (bouton "Appel test immédiat") : bypasse la
// fenêtre horaire et le claim. Le contact doit déjà exister (status 'calling').
// null = an account of the call-centres app deleted meanwhile: nothing dialled.
export async function dialOneNow(opts: {
  phoneNumber: string;
  fromNumber?: string;
  campaignId: string;
  contactId: string;
  userId: string;
  site: string;
}): Promise<{ roomName: string } | null> {
  // MÊME format que dispatchDueJobs (campaign__<campaignId>__<contactId>__…)
  // pour que le worker reconnaisse l'appel test comme une campagne (sinon il
  // tombe sur un autre tenant). Le 4ᵉ segment marque le test.
  const roomName = `campaign__${opts.campaignId}__${opts.contactId}__test${Date.now()}`;
  const { site, ...call } = opts;
  const dial = () => dialContact({ ...call, roomName });
  const res = site === CALL_CENTRES_SITE ? await dialWhileAccountExists(opts.userId, dial) : await dial();
  return res && { roomName: res.roomName };
}
