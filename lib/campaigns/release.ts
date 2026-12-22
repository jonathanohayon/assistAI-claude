// Release of contacts stuck in a call, and completion of campaigns with
// nothing left. SERVER-ONLY. Run by the cron tick
// (/api/cron/campaign-dispatch) BEFORE the dispatch, whatever
// CAMPAIGN_DISPATCH says (off, dry and on): neither statement claims or dials.
//
// Why: a contact in status 'calling' is normally ended by the worker's result
// (/api/agent/campaign-result). When that result never comes (the web process
// died between the mark and the dial, a dial with an unknown outcome and no
// call, a worker that crashed, a result post that failed after its retries, a
// test call whose result never arrived) nothing else ended it: the contact
// held one of the campaign's lines for ever and kept the campaign from
// completing. Separately, a campaign whose last open contact ends WITHOUT a
// result (e.g. 'failed' after three failed dials) stayed 'running' for ever,
// because only the result route completed a campaign.

import { sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import { logEvent } from "@/lib/logger";

/**
 * ONE delay for every contact stuck in 'calling', whatever its call state:
 * 90 minutes since its last call state (or since its creation when it has
 * none, e.g. a test call). The worker caps a call at 60 minutes, then posts
 * its result for at most about 95 seconds (3 tries); and progress posts are
 * fire-and-forget, so a call that is really live can sit at 'dialing' (or
 * with no call state at all) for its whole length. 90 minutes is past any
 * call that can still exist.
 *
 * NO shorter delay for a contact the worker reported 'ended', on purpose:
 * the progress route (/api/agent/campaign-progress) applies a call state by
 * contact id only, so a late 'ended' post from an EARLIER try can land on a
 * contact whose newer call is live. A short delay on 'ended' would then
 * release a live call's contact and free its line (a second call on that
 * line); a line that stays blocked only delays a campaign.
 * The cost: when the worker's result is lost after the call really ended,
 * the line stays held for up to 90 minutes; in a campaign with few lines, a
 * few lost results can hold the whole campaign that long.
 */
export const STUCK_CALL_RELEASE_MINUTES = 90;

/**
 * At most this many contacts are released per pass, oldest first, so one pass
 * stays a short statement and its one event a bounded size. The production
 * cron calls the route about every 5 minutes: 200 per pass drains 2,400 stuck
 * contacts an hour, and a backlog of N takes N / 200 passes (rounded up)
 * × 5 minutes.
 */
export const RELEASE_BATCH_LIMIT = 200;

/** `db` or a transaction. */
export type ReleaseExecutor = Pick<typeof db, "execute">;

export interface ReleasedContact {
  contactId: string;
  campaignId: string;
  userId: string;
  /** The call state the contact was stuck in ('' = none, e.g. a test call). */
  lastState: string;
  /** Whole minutes since that call state (or since the contact's creation when it has none). */
  stuckMinutes: number;
}

export interface ReleaseSummary {
  released: number;
  completed: number;
  /**
   * True ONLY when the pass released a full batch (RELEASE_BATCH_LIMIT
   * contacts): more may remain for the next one. It is not "more remain": a
   * pass that skipped rows another transaction holds (FOR UPDATE SKIP LOCKED:
   * a result being written, a second pass) can release fewer than a batch,
   * so this is false, while those rows are still stuck. The next tick takes
   * them.
   */
  limitReached: boolean;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] } | null)?.rows ?? [])) as Array<Record<string, unknown>>;
}

/**
 * ONE statement: every contact 'calling' for more than the delay becomes
 * 'failed', in every campaign whatever its status, test calls included. It
 * NEVER writes 'queued' (the phone may have rung: calling again is not this
 * rule's decision) and writes no campaign_calls row (there is no call record).
 * The UPDATE re-checks status = 'calling': a result that landed meanwhile wins.
 */
export async function releaseStuckCalls(executor: ReleaseExecutor): Promise<ReleasedContact[]> {
  const result = await executor.execute(sql`
    WITH stuck AS (
      SELECT id, call_state, coalesce(call_state_at, created_at) AS since
      FROM campaign_contacts
      WHERE status = 'calling'
        AND coalesce(call_state_at, created_at) < now() - make_interval(mins => ${STUCK_CALL_RELEASE_MINUTES}::int)
      ORDER BY since
      LIMIT ${RELEASE_BATCH_LIMIT}::int
      FOR UPDATE SKIP LOCKED
    )
    UPDATE campaign_contacts cc
    SET status = 'failed', claimed_at = NULL, next_attempt_at = NULL, call_state = 'ended', call_state_at = now()
    FROM stuck
    WHERE cc.id = stuck.id AND cc.status = 'calling'
    RETURNING cc.id, cc.campaign_id, cc.user_id, stuck.call_state AS last_state, stuck.since,
      floor(extract(epoch FROM (now() - stuck.since)) / 60)::int AS stuck_minutes
  `);
  return rowsOf(result).map((r) => ({
    contactId: String(r.id),
    campaignId: String(r.campaign_id),
    userId: String(r.user_id),
    lastState: String(r.last_state ?? ""),
    stuckMinutes: Number(r.stuck_minutes ?? 0),
  }));
}

/**
 * LOCAL to the release: the contact `alias` is a TEST CALL's contact. The
 * test-call route (app/api/dashboard/campaigns/[id]/test-call) inserts its
 * row with vars {"__test": "true"}. Written once, here; when the shared
 * lib/campaigns/test-contact.ts lands, this fragment is the one to replace
 * with it.
 */
export function releaseTestContactSql(alias: string): SQL {
  // Outer parentheses: safe under a NOT, an AND or an OR wherever it moves.
  return sql`((${sql.raw(alias)}.vars->>'__test') IS NOT DISTINCT FROM 'true')`;
}

/**
 * ONE statement: a running campaign (or only `campaignId`) becomes
 * 'completed' when BOTH hold:
 *   (i)  it has something to finish: at least one contact that is NOT a test
 *        call. A campaign with no contact at all, or holding only test-call
 *        contacts (someone tried the agent before importing leads), stays
 *        running: completing it would leave the leads imported next queued
 *        in a completed campaign;
 *   (ii) nothing is left: NO contact AT ALL, test calls included, is queued
 *        (a retry due later counts), claimed or calling. A test call still
 *        in progress keeps the campaign open.
 * Silent, like the result route's own completion: no event. Returns the
 * completed campaign ids.
 */
export async function completeFinishedCampaigns(executor: ReleaseExecutor, opts: { campaignId?: string } = {}): Promise<string[]> {
  const only = opts.campaignId ? sql`AND c.id = ${opts.campaignId}::uuid` : sql``;
  const result = await executor.execute(sql`
    UPDATE campaigns c
    SET status = 'completed', completed_at = now(), updated_at = now()
    WHERE c.status = 'running' ${only}
      AND EXISTS (SELECT 1 FROM campaign_contacts x WHERE x.campaign_id = c.id AND NOT ${releaseTestContactSql("x")})
      AND NOT EXISTS (SELECT 1 FROM campaign_contacts x
        WHERE x.campaign_id = c.id AND x.status IN ('queued', 'claimed', 'calling'))
    RETURNING c.id
  `);
  return rowsOf(result).map((r) => String(r.id));
}

/**
 * Pure: the ONE server log line of a pass, or null when nothing happened.
 * THIS LINE is counts only: no contact id, campaign id, number or name. The
 * pass's event is another matter: `campaign_contact_released` lists contact
 * and campaign ids, and logEvent mirrors that event to the server log too
 * (lib/logger.ts). Neither ever carries a phone number or a name.
 */
export function releaseLogLine(s: ReleaseSummary): string | null {
  if (s.released === 0 && s.completed === 0) return null;
  const more = s.limitReached ? ` (limit of ${RELEASE_BATCH_LIMIT} reached, more may remain)` : "";
  return `[campaign-release] released ${s.released}, completed ${s.completed}${more}`;
}

/** An error's class and SQLSTATE only: its message may quote a row. */
function errorClass(e: unknown): string {
  const name = e instanceof Error ? e.name : "unknown";
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? `${name} ${code}` : name;
}

export interface ReleaseDeps {
  executor: ReleaseExecutor;
  log: (line: string) => void;
  logError: (...args: unknown[]) => void;
  /** Writes the pass's event (logEvent). */
  writeEvent: typeof logEvent;
}

/**
 * One pass, as the cron tick runs it: release, ONE admin-only
 * `campaign_contact_released` event when at least one contact was released
 * (contact and campaign ids, codes and counts; no account, no number, no
 * name), then the completion sweep, then the counts-only log line. NEVER
 * rejects: each step is caught on its own and says which one failed (the
 * release, the event write, the completion), so a failing step still lets
 * the next ones run and the dispatch that follows is untouched.
 */
export async function runCampaignRelease(deps: Partial<ReleaseDeps> = {}): Promise<ReleaseSummary> {
  const d: ReleaseDeps = {
    executor: db,
    log: (line) => console.log(line),
    logError: (...args) => console.error(...args),
    writeEvent: logEvent,
    ...deps,
  };
  const summary: ReleaseSummary = { released: 0, completed: 0, limitReached: false };
  let released: ReleasedContact[] = [];
  try {
    released = await releaseStuckCalls(d.executor);
    summary.released = released.length;
    summary.limitReached = released.length >= RELEASE_BATCH_LIMIT;
  } catch (e) {
    d.logError("[campaign-release] release failed", errorClass(e));
  }
  if (released.length > 0) {
    // Its own step: the contacts ARE released at this point, so a failure
    // here must not read as a failed release.
    // What this catch covers, exactly: a THROW from the writer, i.e. with
    // logEvent (lib/logger.ts) something that fails BEFORE its insert. A
    // DATABASE failure of the insert itself never reaches it: logEvent
    // catches that, prints its own "[logger] failed: <error message>" line,
    // counts it for the log-failure monitor and returns normally, so the
    // "event not written" line below is NOT printed then. That logger line
    // prints the driver's message, which for a failed insert quotes the
    // statement and its parameters (drizzle's "Failed query: … params: …"),
    // this event's metadata included: contact and campaign ids can appear
    // in it. Never a phone number or a name: the metadata holds none.
    try {
      // ONE admin-only event for the pass (lib/event-classes.ts), with no
      // account: a pass covers several tenants, and the customer is told
      // nothing but the truth on the campaign itself (the contact 'failed').
      // Every released contact is listed: at most RELEASE_BATCH_LIMIT entries
      // of two ids, a short code and a count (about 30 kB of jsonb; the
      // column has no size limit and logEvent none either), so nothing is
      // truncated.
      await d.writeEvent({
        source: "web",
        event: "campaign_contact_released",
        message: "Campaign contacts released: no result received",
        metadata: {
          released: released.length,
          limitReached: summary.limitReached,
          contacts: released.map((r) => ({
            contactId: r.contactId,
            campaignId: r.campaignId,
            lastState: r.lastState,
            stuckMinutes: r.stuckMinutes,
          })),
        },
      });
    } catch (e) {
      d.logError("[campaign-release] event not written", errorClass(e));
    }
  }
  try {
    summary.completed = (await completeFinishedCampaigns(d.executor)).length;
  } catch (e) {
    d.logError("[campaign-release] completion failed", errorClass(e));
  }
  try {
    const line = releaseLogLine(summary);
    if (line) d.log(line);
  } catch {
    // A logger that throws must not reject the pass.
  }
  return summary;
}
