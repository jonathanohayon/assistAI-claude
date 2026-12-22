// Réclamation atomique des contacts à appeler — SERVER-ONLY.
//
// Sélectionne les contacts `queued` de campagnes `running` qui respectent :
// la fenêtre horaire (jour/heure en timezone campagne), la concurrence par
// campagne (par contact, pas par lot), et le backoff (next_attempt_at). Un
// démarrage de campagne ne réclame QUE cette campagne (opts.campaignId). FOR UPDATE SKIP LOCKED évite le
// double-claim entre dispatchers concurrents. Reseed les claims périmés (>10 min).
//
// ONE dispatcher claims at a time (CLAIM_LOCK_KEY below): the free lines of a
// campaign and the per-tick limit are counted on a snapshot, so two claims
// that overlap would each fill them. A dispatcher that finds the lock taken
// yields its turn (claimSkipped), it never waits.

import { sql, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";

export interface CampaignJob {
  contactId: string;
  campaignId: string;
  userId: string;
  /** The CAMPAIGN's owner (campaigns.user_id): whose numbers the caller id is checked against. */
  campaignUserId: string;
  phoneNumber: string;
  contactName: string;
  vars: Record<string, string>;
  attempts: number;
  fromNumber: string;
  objective: string;
  goalPreset: string;
}

/** pg_try_advisory_xact_lock key of the claim (any fixed bigint; "cclaim" in ASCII). */
export const CLAIM_LOCK_KEY = 0x63636c61696d;

const yieldedTurns = new WeakSet<CampaignJob[]>();

/** The (empty) result of a turn yielded to another dispatcher. Exported for the dispatcher's tests. */
export function skippedClaim(): CampaignJob[] {
  const none: CampaignJob[] = [];
  yieldedTurns.add(none);
  return none;
}

/**
 * true = this result is a turn YIELDED to a dispatcher that was claiming at
 * the same instant (nothing was looked at), not "nothing was due". Told by
 * the array's identity: pass the claim's own result, not a copy.
 */
export function claimSkipped(jobs: CampaignJob[]): boolean {
  return yieldedTurns.has(jobs);
}

/**
 * Claims the due contacts, at most `limit` (1 to 50). Returns [] when nothing
 * is due, and ALSO when another dispatcher was claiming at the same instant:
 * that turn is yielded (claimSkipped tells the two apart), the contacts stay
 * queued for the next turn.
 */
export async function claimCampaignJobs(
  limit: number,
  /** Only this campaign (a campaign start); omitted = every running campaign (the cron). */
  opts: { campaignId?: string } = {},
): Promise<CampaignJob[]> {
  // One dispatcher at a time. The statement's row locks only stop two dispatchers
  // that rank the SAME contacts. Both count a campaign's free slots on their
  // own snapshot: when they rank different contacts (the queued set changed
  // between the two snapshots, or the contacts share one created_at, as a
  // bulk import's do, and the two plans order them differently), each fills
  // every free slot. The same goes for `limit`: the second one skips the
  // locked rows and takes the next `limit`.
  // So: ONE transaction (db.transaction = one reserved connection, BEGIN to
  // COMMIT), the advisory lock in a statement of its own, THEN the claim.
  // Under READ COMMITTED each statement takes its snapshot when it starts:
  // the claim's snapshot is taken while the lock is held, so it sees
  // everything the previous holder committed (Postgres releases the lock at
  // the end of the commit). A try-lock inside the claim statement would not
  // do: that statement's snapshot could predate the previous holder's commit.
  // The isolation level is set explicitly: with one snapshot for the whole
  // transaction the claim would again read data older than the lock.
  // Never held while dialling: the lock ends with this transaction, which
  // commits before claimCampaignJobs returns. Lock taken by someone else →
  // nothing is read or written, the turn is yielded (no wait).
  const jobs = await db.transaction(
    async (tx) => {
      const lock = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${CLAIM_LOCK_KEY}::bigint) AS locked`);
      const got = (Array.isArray(lock) ? lock : (lock as { rows?: unknown[] }).rows ?? []) as Array<Record<string, unknown>>;
      if (got[0]?.locked !== true) return null;
      return claimStatementUnlocked(tx, limit, opts);
    },
    { isolationLevel: "read committed" },
  );
  return jobs ?? skippedClaim();
}

/** What runs the claim statement: `db` (one pooled connection per statement) or a transaction. */
type ClaimExecutor = { execute: (query: SQL) => PromiseLike<unknown> };

/**
 * The claim STATEMENT alone, WITHOUT the one-dispatcher lock. Production never
 * calls it directly: claimCampaignJobs is the only caller, on its transaction,
 * after the try-lock (a guard in scripts/tests/campaign-dispatch-skip.test.ts
 * fails on any other reference in lib/ or app/). Exported for ONE reason: the
 * race suite (scripts/tests/campaign-claim-race-db.test.ts) runs it on several
 * connections at once to prove the statement's own `status = 'queued'`
 * re-checks, which stay as defence in depth now that the lock keeps two
 * claims from overlapping. Called without the lock it can exceed a campaign's
 * concurrency and the per-tick limit.
 */
export async function claimStatementUnlocked(
  executor: ClaimExecutor,
  limit: number,
  /** Only this campaign (a campaign start); omitted = every running campaign (the cron). */
  opts: { campaignId?: string } = {},
): Promise<CampaignJob[]> {
  const n = Math.min(Math.max(Math.trunc(limit) || 1, 1), 50);
  const only = opts.campaignId ? sql`AND c.id = ${opts.campaignId}::uuid` : sql``;
  // Concurrency is enforced PER CONTACT: a campaign gets at most
  // (concurrency − in flight) contacts per batch (row_number by age within
  // the campaign). Before, it was checked once per batch against the calls
  // already in flight, so one tick could claim up to `limit` for a campaign.
  // FOR UPDATE can't sit with a window function: rank first, lock after.
  //
  // The call hours are only evaluated for a timezone Postgres knows by name
  // or abbreviation (any letter case, as AT TIME ZONE reads it). AT TIME ZONE
  // raises on any other text, and that error used to fail the whole
  // statement: one bad campaign stopped the claim of every campaign of every
  // account. Such a campaign is now simply not claimed (never dialled at
  // guessed hours, same as isInCallWindow in live.ts). CASE, not AND: only
  // CASE guarantees the hours are not evaluated when the test fails. The
  // zone list is an uncorrelated sub-select, read at most once per statement
  // (pg_timezone_names is a slow view: never join it per row). A POSIX-style
  // spec ("UTC+2") is in neither list: not claimed.
  //
  // `ranked` filters on the statement's snapshot, but the lock and the UPDATE
  // act on each row's LATEST version: a dispatcher that committed its claim
  // meanwhile leaves the row unlocked (nothing to skip) and already 'claimed'.
  // Postgres then re-evaluates only the locking query's own conditions, so
  // `picked` and `updated` re-check status = 'queued' themselves; without it
  // the contact is claimed (and called) a second time.
  const rows = await executor.execute(sql`
    WITH reaped AS (
      UPDATE campaign_contacts
      SET status = 'queued', claimed_at = NULL
      WHERE status = 'claimed' AND claimed_at < now() - interval '10 minutes'
      RETURNING 1
    ),
    ranked AS (
      SELECT cc.id, cc.created_at,
        row_number() OVER (PARTITION BY c.id ORDER BY cc.created_at) AS rn,
        c.concurrency - (
          SELECT count(*) FROM campaign_contacts x
          WHERE x.campaign_id = c.id AND x.status IN ('claimed', 'calling')
        ) AS free_slots
      FROM campaign_contacts cc
      JOIN campaigns c ON c.id = cc.campaign_id
      WHERE cc.status = 'queued'
        AND c.status = 'running'
        ${only}
        AND (cc.next_attempt_at IS NULL OR cc.next_attempt_at <= now())
        AND CASE WHEN lower(c.call_window->>'timezone') IN (
              SELECT lower(name) FROM pg_catalog.pg_timezone_names
              UNION ALL SELECT lower(abbrev) FROM pg_catalog.pg_timezone_abbrevs
            ) THEN
            EXTRACT(DOW FROM (now() AT TIME ZONE (c.call_window->>'timezone')))::int
            IN (SELECT jsonb_array_elements_text(c.call_window->'days')::int)
        AND EXTRACT(HOUR FROM (now() AT TIME ZONE (c.call_window->>'timezone')))::int
            >= (c.call_window->>'startHour')::int
        AND EXTRACT(HOUR FROM (now() AT TIME ZONE (c.call_window->>'timezone')))::int
            < (c.call_window->>'endHour')::int
            ELSE false END
    ),
    picked AS (
      SELECT cc.id
      FROM campaign_contacts cc
      WHERE cc.id IN (SELECT id FROM ranked WHERE rn <= free_slots)
        AND cc.status = 'queued'
      ORDER BY cc.created_at
      LIMIT ${n}
      FOR UPDATE OF cc SKIP LOCKED
    ),
    updated AS (
      UPDATE campaign_contacts cc
      SET status = 'claimed', claimed_at = now(), attempts = attempts + 1
      WHERE cc.id IN (SELECT id FROM picked)
        AND cc.status = 'queued'
      RETURNING cc.id, cc.campaign_id, cc.user_id, cc.phone_number,
                cc.contact_name, cc.vars, cc.attempts
    )
    SELECT u.id AS contact_id, u.campaign_id, u.user_id, u.phone_number,
           u.contact_name, u.vars, u.attempts,
           c.user_id AS campaign_user_id, c.from_number, c.objective, c.goal_preset
    FROM updated u
    JOIN campaigns c ON c.id = u.campaign_id
  `);

  const list = (Array.isArray(rows) ? rows : (rows as { rows?: unknown[] }).rows ?? []) as Array<
    Record<string, unknown>
  >;
  return list.map((r) => ({
    contactId: String(r.contact_id),
    campaignId: String(r.campaign_id),
    userId: String(r.user_id),
    campaignUserId: String(r.campaign_user_id),
    phoneNumber: String(r.phone_number ?? ""),
    contactName: String(r.contact_name ?? ""),
    vars: (r.vars as Record<string, string>) ?? {},
    attempts: Number(r.attempts ?? 1),
    fromNumber: String(r.from_number ?? ""),
    objective: String(r.objective ?? ""),
    goalPreset: String(r.goal_preset ?? "custom"),
  }));
}
