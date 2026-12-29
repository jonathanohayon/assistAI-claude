// Connector number claims (B5): the DB side of a claimed number's life and
// its RELEASE, SERVER-ONLY. Imported by the B4 writes (lib/connectors/write.ts:
// the attach checks, the release on delete) and by the claim / cleanup
// (lib/connectors/numbers.ts). Never imports write.ts (no cycle).
//
// A claim's statuses (connector_number_claims.status):
//   pending   → the purchase is in flight (inserted under the account lock);
//   active    → bought: a phone_numbers row of the account (phone_number_id);
//   releasing → its connector was deleted (or it stayed unattached past
//               UNATTACHED_RELEASE_AFTER_MS): the number is being released;
//               it can't be attached any more (409 number_releasing);
//   released  → released at the provider and off the LiveKit trunk, its
//               phone_numbers row deleted;
//   unknown   → the purchase's answer was lost (timeout / network / 5xx):
//               the cleanup looks the number up at the provider by its
//               friendly name, then attaches it or releases it;
//   failed    → the purchase failed or was rolled back (nothing kept). With
//               a provider SID and no released_at: the rollback's release
//               failed, the cleanup retries it (retryFailedRelease).
//
// THE RELEASE RULE: a number bought through a B5 claim is released when its
// connector is deleted (numberKept: false). Any other number (a reception
// onboarding number, an admin-mapped one) is never released by a connector
// delete (numberKept: true).
//
// The release runs AFTER the delete committed, through the provider that sold
// it (twilio | dry), whatever CONNECTOR_NUMBERS says (stopping a cost is
// always allowed): provider release (Twilio: stops billing and leaves the
// Twilio SIP trunk), then the LiveKit allow-list removal, then the
// phone_numbers row is deleted and the claim marked released. A failure
// leaves the claim "releasing" (both provider steps are idempotent), raises
// ONE admin alert naming the claim id and the provider's reference (no
// account, no e-mail, no name, never the whole number), and the cleanup
// (app/api/cron/connector-numbers) retries it.

import { and, eq, inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { connectorNumberClaims, connectors, events, phoneNumbers, users } from "@/lib/db/schema";
import { scrubbedEventRow } from "@/lib/event-pii";
import { logEvent } from "@/lib/logger";
import type { ProviderKind } from "@/lib/phone/provider";

import { claimConnectorId, claimUnlinkedSql, deletedAccountKeySql, ofDeletedAccount, ofDeletedAccountSql } from "./claim-connector";
import { numberProvider } from "./numbers-provider";
import { classifyReleaseFailure } from "./release-failure";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Tx | typeof db;

const HOUR_MS = 3600_000;

/** A claimed number not attached to a connector within this delay is released by the cleanup. */
export const UNATTACHED_RELEASE_AFTER_MS = 24 * HOUR_MS;
/** A claim still "pending" after this (a crashed request) is settled by the cleanup. */
export const PENDING_STALE_AFTER_MS = HOUR_MS;

/** Side effects, swappable by the tests (production never reassigns them). */
export const numberClaimDeps = {
  alert: alertAdmins,
  provider: numberProvider,
  /** The clock of the alert keys (the cap-hit hour); tests pin it. */
  now: (): Date => new Date(),
};

export type ClaimRow = typeof connectorNumberClaims.$inferSelect;

/** The claim (active or releasing) behind each of these phone_numbers rows. */
export async function claimsForNumbers(r: Reader, phoneNumberIds: string[]): Promise<ClaimRow[]> {
  if (!phoneNumberIds.length) return [];
  return r
    .select()
    .from(connectorNumberClaims)
    .where(and(inArray(connectorNumberClaims.phoneNumberId, phoneNumberIds), inArray(connectorNumberClaims.status, ["active", "releasing"])));
}

/**
 * The attach refusal for a connector on these numbers (B4's create, legacy
 * conversion included), or null. A number bought through a claim:
 *   - claimed by ANOTHER user → 404 number_not_found (as any foreign number);
 *   - claimed from another site than the attaching account's → 409 number_wrong_site
 *     (a vox number never serves a reception account, or the reverse);
 *   - being released → 409 number_releasing.
 */
export async function claimAttachRefusal(
  r: Reader,
  account: { userId: string; site: string },
  phoneNumberIds: string[],
): Promise<{ status: 404 | 409; error: "number_not_found" | "number_wrong_site" | "number_releasing" } | null> {
  for (const c of await claimsForNumbers(r, phoneNumberIds)) {
    if (c.userId !== account.userId) return { status: 404, error: "number_not_found" };
    if (c.site !== account.site) return { status: 409, error: "number_wrong_site" };
    if (c.status === "releasing") return { status: 409, error: "number_releasing" };
  }
  return null;
}

/**
 * THE release rule's test, ONE predicate: the claim rows that make a delete
 * RELEASE this number = an ACTIVE claim of this account behind it. Used by
 * the delete (markClaimReleasing) AND the card's `deleteReleasesNumber` (B7,
 * lib/connectors/page.ts, an EXISTS over the same condition with the row's
 * own column) AND the account-wide release (releaseAccountClaims, null).
 * `phoneNumberId` = a value, the connectors column, or null (all of them).
 */
export function releasingClaimWhere(userId: string, phoneNumberId: string | AnyColumn | null): SQL {
  return and(
    // null = every number of the account (its trial ended / it is deleted: releaseAccountClaims).
    phoneNumberId === null ? undefined : eq(connectorNumberClaims.phoneNumberId, phoneNumberId as string),
    eq(connectorNumberClaims.userId, userId),
    eq(connectorNumberClaims.status, "active"),
  )!;
}

/** B7: SQL true when deleting the connector on `phoneNumberId` would release its number. */
export function deleteReleasesNumberSql(userId: string, phoneNumberId: AnyColumn): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM ${connectorNumberClaims} WHERE ${releasingClaimWhere(userId, phoneNumberId)})`;
}

/**
 * Inside the delete's transaction: the ACTIVE claim behind the deleted
 * connector's number flips to "releasing" (atomic with the soft delete).
 * Returns its id, or null (a number not bought through B5: kept).
 */
export async function markClaimReleasing(tx: Tx, userId: string, phoneNumberId: string | null): Promise<string | null> {
  if (!phoneNumberId) return null;
  const [c] = await tx
    .update(connectorNumberClaims)
    .set({ status: "releasing", updatedAt: new Date() })
    .where(releasingClaimWhere(userId, phoneNumberId))
    .returning({ id: connectorNumberClaims.id });
  return c?.id ?? null;
}

const releaseAlertKey = (claimId: string) => `connector_number_release_failed:${claimId}`;

/**
 * Failed provider attempts (a release, a reconciliation lookup) of ONE claim
 * before its alert turns CRITICAL (VP 04/12): the cleanup runs hourly, so
 * about 6 h of failures. Below it, each failure raises a "warning" alert
 * (deduped 6 h; at night it waits, the next hourly run re-raises it).
 */
export const RELEASE_ATTEMPTS_BEFORE_CRITICAL = 6;

/** A number as the alerts name it: never whole; the provider's reference finds it. */
type NamedNumber = { e164: string; twilioSid: string };
const numberText = (n: NamedNumber | null | undefined) => (n ? `number ending ${n.e164.slice(-2)}, provider reference ${n.twilioSid || "unknown"}` : "number unknown");

/**
 * One admin alert naming the claim id and the provider's reference (admins
 * release it by hand there from it). No account id, no e-mail, no name, never
 * the whole number.
 */
export async function alertReleaseFailed(
  claimId: string,
  number: NamedNumber | null,
  what: string,
  severity: "warning" | "critical" = "warning",
): Promise<void> {
  try {
    await numberClaimDeps.alert({
      key: releaseAlertKey(claimId),
      subject: "Connector number: release failed",
      body: `${what} Claim ${claimId}, ${numberText(number)}. The number may still be billed; the connector-numbers cleanup retries it.`,
      dedupMs: 6 * HOUR_MS,
      severity,
    });
  } catch {
    // alertAdmins never throws; a swapped dep might. Never fail the caller.
  }
}

/**
 * One more failed provider attempt for this claim: release_attempts + 1,
 * then the alert: past RELEASE_ATTEMPTS_BEFORE_CRITICAL a CRITICAL one
 * (connector_number_release_stuck:<claimId>, deduped 24 h), else the warning.
 * Never throws.
 */
export async function noteFailedAttempt(claimId: string, what: string): Promise<number> {
  let attempts = 0;
  let number: NamedNumber | null = null;
  try {
    const [r] = await db
      .update(connectorNumberClaims)
      .set({ releaseAttempts: sql`${connectorNumberClaims.releaseAttempts} + 1`, updatedAt: new Date() })
      .where(eq(connectorNumberClaims.id, claimId))
      .returning({ n: connectorNumberClaims.releaseAttempts, e164: connectorNumberClaims.e164, twilioSid: connectorNumberClaims.twilioSid });
    attempts = r?.n ?? 0;
    number = r ?? null;
  } catch {
    // The count is best effort; the alert below still goes out.
  }
  if (attempts >= RELEASE_ATTEMPTS_BEFORE_CRITICAL) {
    try {
      await numberClaimDeps.alert({
        key: `connector_number_release_stuck:${claimId}`,
        subject: "Connector number: release STILL failing",
        // The provider's reference: an admin acts from the alert alone; no customer data.
        body: `${what} Claim ${claimId}, ${numberText(number)}: ${attempts} failed attempts. The number is probably still billed: release it by hand at the provider, then check the claim.`,
        dedupMs: 24 * HOUR_MS,
        severity: "critical",
      });
    } catch {
      // Never fail the caller.
    }
  } else {
    await alertReleaseFailed(claimId, number, what);
  }
  return attempts;
}

/**
 * Who a claim's event is logged for: EVERY claim event of the cleanup path
 * (releaseClaim, retryFailedRelease, lib/connectors/numbers.ts cleanupLog and
 * reconcileUnknownClaim) goes through it. events.user_id is a foreign key to
 * users: once the account is deleted (its claims outlive it, the hourly
 * cleanup keeps settling them) an insert with its id fails and logEvent
 * swallows it, losing the audit row. So: the account still exists → its id
 * (rows unchanged, `metadata` empty); gone → user_id null + `{ accountId }`
 * to spread into the event's metadata. A row recorded by a deletion
 * (recordDeletedAccountNumbers) names no account at all.
 */
export async function claimEventUserId(claim: { userId: string; idempotencyKey: string }): Promise<{ userId: string | null; metadata: { accountId?: string } }> {
  if (ofDeletedAccount(claim)) return { userId: null, metadata: {} };
  try {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, claim.userId)).limit(1);
    return u ? { userId: claim.userId, metadata: {} } : { userId: null, metadata: { accountId: claim.userId } };
  } catch {
    return { userId: claim.userId, metadata: {} };
  }
}

/**
 * Does another row of ours hold this claim's number?
 *   number: ANOTHER account, by the provider's reference (or, the number being
 *           mapped by hand there, a row without a reference): never released here;
 *   line:   any other row with the same number, whatever its reference: its
 *           LiveKit entry stays (that list knows numbers only).
 */
async function heldElsewhere(c: ClaimRow): Promise<{ number: boolean; line: boolean }> {
  const r = (await db.execute(sql`
    SELECT coalesce(bool_or(h.user_id <> ${c.userId} AND (h.sid = '' OR h.sid = ${c.twilioSid})), false) AS number, count(*) > 0 AS line
      FROM (
        SELECT p.user_id, p.twilio_sid AS sid FROM phone_numbers p
         WHERE p.id IS DISTINCT FROM ${c.phoneNumberId}::uuid
           AND (p.phone_number IN (${c.e164}, ${`whatsapp:${c.e164}`}) OR (p.twilio_sid <> '' AND p.twilio_sid = ${c.twilioSid}))
        UNION ALL
        SELECT k.user_id, coalesce(nullif(k.twilio_sid, ''), 'not known yet') FROM connector_number_claims k
         WHERE k.id <> ${c.id} AND k.status IN ('pending', 'unknown', 'active')
           AND (k.e164 = ${c.e164} OR (k.twilio_sid <> '' AND k.twilio_sid = ${c.twilioSid}))
      ) h`)) as unknown;
  const [row] = (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as { number: boolean; line: boolean }[];
  return { number: row?.number === true, line: row?.line === true };
}

/**
 * Gives the claim's number back: the provider's release, then off the LiveKit
 * allow-list. In that order: while the release fails, a number whose account
 * is still there keeps its line. The list knows numbers only, so who holds the
 * number is read AGAIN before the removal (a connector's
 * purchase writes its row first; the onboarding's, just after the line).
 * Both are idempotent (already gone = done). Throws when either failed.
 * "kept" = another account of ours holds the number: nothing was called.
 */
async function giveBack(c: ClaimRow): Promise<"given back" | "kept"> {
  if (notTwilios(c)) return "kept";
  if ((await heldElsewhere(c)).number) return "kept";
  const provider = await numberClaimDeps.provider(c.provider as ProviderKind);
  await provider.release(c.twilioSid);
  if (!(await heldElsewhere(c)).line) await provider.removeFromTrunk(c.e164);
  return "given back";
}

/**
 * A reference typed by an admin (internal-restore-admin-google) may not be
 * Twilio's: Twilio would answer "not found", which reads as released.
 */
const notTwilios = (c: ClaimRow): boolean => c.provider === "twilio" && ofDeletedAccount(c) && !c.twilioSid.startsWith("PN");

/** One admin alert: a claim closed without a release, its number being another row's or its reference not Twilio's. */
const alertKept = (c: ClaimRow) =>
  numberClaimDeps
    .alert({
      key: `connector_number_kept:${c.id}`,
      subject: notTwilios(c) ? "Number not released: not a Twilio reference" : "Number not released: another account holds it",
      body: notTwilios(c)
        ? `Claim ${c.id}, ${numberText(c)}: this reference is not Twilio's, so nothing was released. If the number is still billed, give it back by hand.`
        : `Claim ${c.id}, ${numberText(c)}: another account of ours holds this number, so it was not released. Check that this is right.`,
      dedupMs: 24 * HOUR_MS,
      severity: "warning",
    })
    .catch(() => undefined);

/**
 * Releases a claim in "releasing": provider release, LiveKit removal, then
 * the phone_numbers row deleted (unless a live connector holds it: never
 * the case through the routes, kept as a guard) and the claim marked
 * released. Never throws: "failed" = left releasing, alert raised.
 */
export async function releaseClaim(claimId: string): Promise<"released" | "failed"> {
  const [c] = await db.select().from(connectorNumberClaims).where(eq(connectorNumberClaims.id, claimId)).limit(1);
  if (!c) return "failed";
  if (c.status === "released") return "released";
  if (c.status !== "releasing") return "failed";
  let kept = false;
  try {
    kept = (await giveBack(c)) === "kept";
  } catch (e) {
    const owner = await claimEventUserId(c);
    // A closed code (./release-failure.ts), never the provider's text.
    await logEvent({
      source: "web",
      event: "connector_number_release_failed",
      message: "connector_number_release_failed",
      level: "error",
      userId: owner.userId,
      // Audit row (lib/events/audit-events.ts): ids + a closed code, no error text (the admin alert below carries the case).
      metadata: { claimId: c.id, accountId: owner.metadata.accountId, connectorId: claimConnectorId(c), outcome: classifyReleaseFailure(e) },
    });
    await noteFailedAttempt(c.id, "A claimed connector number could not be released at the provider or removed from the LiveKit trunk.");
    return "failed";
  }
  await db.transaction(async (tx) => {
    // The number, then its claim: the order of every delete of a number (ON
    // DELETE SET NULL) and of an account's deletion.
    if (c.phoneNumberId) {
      await tx
        .delete(phoneNumbers)
        .where(
          and(
            eq(phoneNumbers.id, c.phoneNumberId),
            sql`NOT EXISTS (SELECT 1 FROM ${connectors} WHERE ${connectors.phoneNumberId} = ${phoneNumbers.id} AND ${connectors.deletedAt} IS NULL)`,
          ),
        );
    }
    const now = new Date();
    await tx
      .update(connectorNumberClaims)
      .set({ status: "released", releasedAt: now, updatedAt: now })
      .where(and(eq(connectorNumberClaims.id, c.id), eq(connectorNumberClaims.status, "releasing")));
  });
  if (kept) {
    await alertKept(c);
    return "released";
  }
  const owner = await claimEventUserId(c);
  await logEvent({
    source: "web",
    event: "connector_number_released",
    message: "connector_number_released",
    userId: owner.userId,
    metadata: { claimId: c.id, accountId: owner.metadata.accountId, connectorId: claimConnectorId(c), provider: c.provider },
  });
  // A claim queued by a trial's end (releaseAccountClaims "trial_ended"),
  // released now (at the pause, or LATE by the cleanup's retry): the
  // customer is told, once (recordTrialEndRelease).
  if (await queuedByTrialEnd(c.id)) await recordTrialEndRelease(c.userId, c.id);
  return "released";
}

/** The event a paused account's page and e-mail read (lib/connectors/trial-end-number.ts numberReleasedAtPause). */
export const TRIAL_END_RELEASE_EVENT = "connector_number_released_trial_end";

/** Whether this claim was queued for release by its account's trial end. */
async function queuedByTrialEnd(claimId: string): Promise<boolean> {
  try {
    const [e] = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.event, "connector_number_release_queued"),
          sql`${events.metadata}->>'claimId' = ${claimId}`,
          sql`${events.metadata}->>'reason' = 'trial_ended'`,
        ),
      )
      .limit(1);
    return !!e;
  } catch {
    return false;
  }
}

/**
 * ONE event per account, TRIAL_END_RELEASE_EVENT { claimId } (number-free:
 * tenant-readable), written only while the account is still paused
 * (trial_paused: reactivated / paid before the release → nothing) and only if
 * none exists yet; under the account lock (two runs never write two). No
 * e-mail here: the paused e-mail went out at the pause. Never throws.
 */
export async function recordTrialEndRelease(userId: string, claimId: string): Promise<boolean> {
  try {
    return await db.transaction(async (tx) => {
      const [u] = await tx.select({ s: users.subscriptionStatus }).from(users).where(eq(users.id, userId)).for("update");
      if (u?.s !== "trial_paused") return false;
      const [prior] = await tx
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.userId, userId), eq(events.event, TRIAL_END_RELEASE_EVENT)))
        .limit(1);
      if (prior) return false;
      await tx.insert(events).values(
        scrubbedEventRow({
          level: "info",
          source: "web",
          event: TRIAL_END_RELEASE_EVENT,
          message: TRIAL_END_RELEASE_EVENT,
          userId,
          metadata: { claimId },
        }),
      );
      return true;
    });
  } catch {
    return false;
  }
}

/**
 * SQL: a FAILED claim still holding a provider SID whose release was never
 * confirmed (released_at NULL): a rollback whose inline release failed, or a
 * reconciled "unknown" purchase whose release failed. The cleanup retries it.
 */
export function failedUnreleasedSql(): SQL {
  const C = connectorNumberClaims;
  return sql`(${C.status} = 'failed' AND ${C.twilioSid} <> '' AND ${C.releasedAt} IS NULL)`;
}

/**
 * SQL: a connector number whose release is NOT confirmed yet (VP 17/12, the
 * hourly summary's count): a claim stuck "releasing" (its release failed,
 * retried by the connector-numbers cleanup) or failedUnreleasedSql. The claim
 * rows outlive the account, so a deleted account's failures are counted too.
 */
export function unresolvedClaimReleaseSql(): SQL {
  const C = connectorNumberClaims;
  return sql`(${C.status} = 'releasing' OR ${failedUnreleasedSql()})`;
}

/** How many connector numbers are still unreleased after a failure (unresolvedClaimReleaseSql). Throws on a DB error. */
export async function countUnresolvedClaimReleases(): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(connectorNumberClaims).where(unresolvedClaimReleaseSql());
  return Number(r?.n ?? 0);
}

/**
 * The retry of a FAILED claim's release (VP 04/12): provider release +
 * LiveKit removal (both idempotent: a number already gone answers 404, which
 * the Twilio release tolerates), then released_at is set; the status stays
 * "failed" (the key's replay keeps answering 502 purchase_failed). A failure
 * → release_attempts + 1 and the alert (CRITICAL past the limit). Never throws.
 */
export async function retryFailedRelease(claimId: string): Promise<"released" | "failed"> {
  const [c] = await db
    .select()
    .from(connectorNumberClaims)
    .where(and(eq(connectorNumberClaims.id, claimId), failedUnreleasedSql()))
    .limit(1);
  if (!c) return "failed";
  let kept = false;
  try {
    kept = (await giveBack(c)) === "kept";
  } catch (e) {
    const owner = await claimEventUserId(c);
    // A closed code (./release-failure.ts), never the provider's text.
    await logEvent({
      source: "web",
      event: "connector_number_release_failed",
      message: "connector_number_release_failed",
      level: "error",
      userId: owner.userId,
      metadata: { claimId: c.id, accountId: owner.metadata.accountId, connectorId: claimConnectorId(c), outcome: classifyReleaseFailure(e) },
    });
    await noteFailedAttempt(c.id, "A rolled-back connector number purchase could not be released at the provider.");
    return "failed";
  }
  const now = new Date();
  await db
    .update(connectorNumberClaims)
    .set({ releasedAt: now, updatedAt: now })
    .where(and(eq(connectorNumberClaims.id, c.id), failedUnreleasedSql()));
  if (kept) {
    await alertKept(c);
    return "released";
  }
  const owner = await claimEventUserId(c);
  await logEvent({
    source: "web",
    event: "connector_number_released",
    message: "connector_number_released",
    userId: owner.userId,
    metadata: { claimId: c.id, accountId: owner.metadata.accountId, connectorId: claimConnectorId(c), provider: c.provider, after: "failed" },
  });
  return "released";
}

/**
 * Claims of this account not yet released whose number no live connector
 * holds (they use a slot). A PENDING claim linked to a connector
 * (connector_id, or the old key form: lib/connectors/claim-connector.ts) is
 * not counted: its connector already holds the slot.
 */
export async function unattachedClaimCount(r: Reader, userId: string): Promise<number> {
  const [row] = await r
    .select({ n: sql<number>`count(*)` })
    .from(connectorNumberClaims)
    .where(
      and(
        eq(connectorNumberClaims.userId, userId),
        sql`((${connectorNumberClaims.status} = 'pending' AND ${claimUnlinkedSql()}) OR (${connectorNumberClaims.status} = 'active' AND ${connectorNumberClaims.phoneNumberId} IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM ${connectors} WHERE ${connectors.phoneNumberId} = ${connectorNumberClaims.phoneNumberId} AND ${connectors.deletedAt} IS NULL)))`,
      ),
    );
  return Number(row?.n ?? 0);
}

/**
 * THE OTHER HALF of the number gate (VP 04/12): every number this account
 * holds through a claim is released, through the SAME path as a connector
 * delete. Used when its trial ends unpaid (the trial-cleanup cron, at the
 * pause), when the account is deleted (lib/release-user.ts, BEFORE its
 * rows go) and 30 days after an unpaid subscription ended, once its owner was
 * warned (lib/expired-numbers-deps.ts). In ONE transaction under the account lock: each ACTIVE claim →
 * "releasing" and the account's connectors holding its number are detached
 * (phone_number_id NULL; the connector itself stays). After the commit:
 * releaseClaim each (provider release + LiveKit removal + the phone_numbers
 * row deleted + the claim "released"). A failed release leaves the claim
 * "releasing" + one admin alert; the hourly connector-numbers cleanup
 * retries it (the claim rows outlive the account: user_id is no foreign key).
 * `stillDue(tx)` re-checks the reason under the lock (e.g. still paused);
 * false → nothing is touched. Never throws on a release failure.
 */
export async function releaseAccountClaims(
  userId: string,
  why: "trial_ended" | "subscription_expired",
  stillDue: (tx: Tx) => Promise<boolean> = async () => true,
): Promise<{ released: number; failed: number; releasedIds: string[] }> {
  const ids = await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    if (!(await stillDue(tx))) return [] as Array<{ id: string; phoneNumberId: string | null }>;
    const flipped = await tx
      .update(connectorNumberClaims)
      .set({ status: "releasing", updatedAt: new Date() })
      .where(releasingClaimWhere(userId, null))
      .returning({ id: connectorNumberClaims.id, phoneNumberId: connectorNumberClaims.phoneNumberId });
    const nums = flipped.map((c) => c.phoneNumberId).filter((x): x is string => !!x);
    if (nums.length) {
      await tx
        .update(connectors)
        .set({ phoneNumberId: null, updatedAt: new Date() })
        .where(and(eq(connectors.userId, userId), inArray(connectors.phoneNumberId, nums)));
    }
    return flipped;
  });
  let released = 0;
  let failed = 0;
  const releasedIds: string[] = [];
  for (const c of ids) {
    await logEvent({
      source: "web",
      event: "connector_number_release_queued",
      message: "connector_number_release_queued",
      userId,
      metadata: { claimId: c.id, reason: why },
    });
    if ((await releaseClaim(c.id)) === "released") {
      released++;
      releasedIds.push(c.id);
    } else failed++;
  }
  return { released, failed, releasedIds };
}

/**
 * Inside an account's deletion (lib/release-user.ts), its users row locked:
 * every number it holds becomes a row to release, and none of its rows names
 * it any more (a random id and key each). A connector number has its row; a
 * number with no row of this account still to settle (an older one, or one
 * whose row is closed) gets one, dated from the number so that the daily
 * purchase cap does not count it. A number without a provider
 * reference (mapped by hand) has nothing to release. Returns the rows to
 * release once the deletion is committed; what is missed then, the hourly
 * connector-numbers cleanup releases.
 */
export async function recordDeletedAccountNumbers(tx: Tx, userId: string): Promise<string[]> {
  const C = connectorNumberClaims;
  // The numbers before their claims (releaseClaim's order).
  await tx.select({ id: phoneNumbers.id }).from(phoneNumbers).where(eq(phoneNumbers.userId, userId)).orderBy(phoneNumbers.id).for("update");
  await tx.execute(sql`
    INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, created_at)
    SELECT p.user_id, u.site, ${deletedAccountKeySql()}, regexp_replace(p.phone_number, '^whatsapp:', ''), p.country_code, 'twilio', p.twilio_sid, 'releasing', p.created_at
      FROM phone_numbers p JOIN users u ON u.id = p.user_id
     WHERE p.user_id = ${userId} AND p.twilio_sid <> ''
       AND NOT EXISTS (SELECT 1 FROM connector_number_claims k WHERE k.user_id = p.user_id AND k.twilio_sid = p.twilio_sid AND k.status IN ('pending', 'unknown', 'active', 'releasing'))`);
  const rows = await tx
    .update(C)
    .set({
      userId: sql`gen_random_uuid()`,
      idempotencyKey: deletedAccountKeySql() as SQL<string>,
      status: sql`CASE WHEN ${C.status} = 'active' THEN 'releasing' ELSE ${C.status} END`,
      updatedAt: new Date(),
    })
    .where(eq(C.userId, userId))
    .returning({ id: C.id, status: C.status });
  return rows.filter((r) => r.status === "releasing").map((r) => r.id);
}

/** Removes a deletion's rows once nothing is left to release, and the daily purchase cap (24 h) no longer counts them. */
export async function removeSettledDeletionRows(): Promise<number> {
  const C = connectorNumberClaims;
  const gone = await db
    .delete(C)
    .where(
      and(
        ofDeletedAccountSql(),
        inArray(C.status, ["released", "failed"]),
        sql`NOT ${failedUnreleasedSql()}`,
        sql`${C.createdAt} < now() - make_interval(hours => 24)`,
      ),
    )
    .returning({ id: C.id });
  return gone.length;
}
