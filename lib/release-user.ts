import { eq } from "drizzle-orm";

import { scrubAccountEvents } from "@/lib/events/scrub-account";
import { recordDeletedAccountNumbers, releaseClaim } from "@/lib/connectors/number-claims";
import { db } from "@/lib/db";
import { retryOnLockConflict } from "@/lib/db/retry-lock-conflict";
import { paymentOrders, phoneNumbers, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { recordTrialHistory } from "@/lib/trial-history";
import { removeNumberFromTrunk } from "@/lib/livekit-sip";
import { releaseNumber } from "@/lib/twilio-numbers";

export interface ReleaseSummary {
  releasedCount: number;
  failedCount: number;
  errors: string[];
}

/**
 * Releases an account's older numbers (no connector claim), best effort: the
 * end of a paused trial (app/api/cron/trial-cleanup Phase 3). The account
 * stays; its deletion goes through fullyDeleteUser instead.
 */
export async function releaseAllTwilioNumbersFor(
  userId: string,
): Promise<ReleaseSummary> {
  const summary: ReleaseSummary = {
    releasedCount: 0,
    failedCount: 0,
    errors: [],
  };

  const numbers = await db
    .select({
      id: phoneNumbers.id,
      phoneNumber: phoneNumbers.phoneNumber,
      twilioSid: phoneNumbers.twilioSid,
    })
    .from(phoneNumbers)
    .where(eq(phoneNumbers.userId, userId));

  for (const n of numbers) {
    if (!n.twilioSid) {
      // Numéro mappé manuellement (ex: admin restore) sans SID Twilio
      // → rien à libérer côté Twilio, on skip.
      continue;
    }
    try {
      await releaseNumber(n.twilioSid);
      summary.releasedCount++;
      await logEvent({
        source: "web",
        event: "twilio_number_released",
        message: "twilio_number_released",
        userId,
        // Audit row (lib/events/audit-events.ts): the provider SID only.
        metadata: { sid: n.twilioSid },
      });
      // Also drop it from the LiveKit inbound trunk allowlist. This was never
      // called: every released number stayed on the trunk (14 of 15 at the
      // 01/11/2026 audit), still accepted by LiveKit. Best-effort: the Twilio
      // release already happened; scripts/livekit-trunk-cleanup.ts reconciles.
      try {
        await removeNumberFromTrunk(n.phoneNumber);
      } catch {
        await logEvent({
          source: "web",
          event: "livekit_trunk_remove_failed",
          message: "livekit_trunk_remove_failed",
          level: "warn",
          userId,
          // Audit row: the SID only, no error text (VP 17/12).
          metadata: { sid: n.twilioSid },
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "release failed";
      summary.failedCount++;
      summary.errors.push(`${n.phoneNumber}: ${msg}`);
      await logEvent({
        source: "web",
        event: "twilio_number_release_failed",
        message: "twilio_number_release_failed",
        level: "error",
        userId,
        // Audit row: the SID only, no error text (VP 17/12; the text stays in summary.errors).
        metadata: { sid: n.twilioSid },
      });
    }
  }

  return summary;
}

/**
 * The deletion did NOT happen: the database refused it, or it never reached
 * its commit. Nothing was deleted, no number was released. Thrown only when
 * that is certain (a connection lost during the commit is not: its own error
 * goes up).
 */
export class DeletionUndoneError extends Error {
  constructor(readonly code: string) {
    super(`account deletion undone (${code})`);
    this.name = "DeletionUndoneError";
  }
}

/**
 * The Postgres code of a refusal by the server, or null (no answer, a server
 * going away, not a database error). Only an error the server SENT has a
 * severity: a socket's code can look like Postgres's (EPIPE).
 */
function refusalCode(e: unknown): string | null {
  type Sent = { code?: unknown; severity?: unknown } | null | undefined;
  for (const x of [e as Sent, (e as { cause?: Sent } | null)?.cause]) {
    if (x?.severity === "ERROR" && typeof x.code === "string") return /^(08|57P)/.test(x.code) ? null : x.code;
  }
  return null;
}

/**
 * Deletes an account. In ONE transaction, its users row locked first:
 *   - its numbers become rows to release, naming nobody
 *     (lib/connectors/number-claims.ts recordDeletedAccountNumbers);
 *   - its events are scrubbed to ids + codes + numbers (#702,
 *     lib/events/scrub.ts): they outlive it (user_id set null);
 *   - its payment orders outlive it too (migration 0079): their one personal
 *     column, raw_response, is nulled;
 *   - the users row goes; the cascade takes agent_configs, calls,
 *     phone_numbers, verifications.
 * The numbers are released AFTER the commit, best effort: what fails (or a
 * crash here) stays recorded and the hourly connector-numbers cleanup retries.
 * Throws DeletionUndoneError when nothing was deleted, for certain.
 */
export async function fullyDeleteUser(userId: string): Promise<{
  release: ReleaseSummary;
  email: string | null;
}> {
  const release: ReleaseSummary = { releasedCount: 0, failedCount: 0, errors: [] };
  let committing = false;
  let done: { email: string; toRelease: string[] } | null;
  try {
    // ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): the account's
    // e-mail is remembered (keyed hash, per site) while the users row is still
    // there to read. Never throws: a failure alerts and the deletion goes on.
    await recordTrialHistory(userId, "deletion");
    // Run again when Postgres stops it for a lock conflict with another
    // transaction (lib/db/retry-lock-conflict.ts): database work only.
    done = await retryOnLockConflict(() =>
      db.transaction(async (tx) => {
        committing = false;
        const [target] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).for("update");
        if (!target) return null;
        const toRelease = await recordDeletedAccountNumbers(tx, userId);
        await scrubAccountEvents(tx, userId);
        await tx.update(paymentOrders).set({ rawResponse: null }).where(eq(paymentOrders.userId, userId));
        await tx.delete(users).where(eq(users.id, userId));
        committing = true;
        return { email: target.email, toRelease };
      }),
      undefined,
      // A count and a code: never the account.
      (failed, code) => console.warn(`[account-deletion] try ${failed} stopped (${code}), trying again`),
    );
  } catch (e) {
    const code = refusalCode(e);
    if (committing && !code) throw e;
    throw new DeletionUndoneError(code ?? "not committed");
  }
  if (!done) return { release, email: null };
  for (const claimId of done.toRelease) {
    const r = await releaseClaim(claimId).catch(() => "failed" as const);
    if (r === "released") release.releasedCount++;
    else release.failedCount++;
  }
  return { release, email: done.email };
}
