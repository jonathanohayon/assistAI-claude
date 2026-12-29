import { eq } from "drizzle-orm";

import { scrubAccountEvents } from "@/lib/events/scrub-account";
import { releaseAccountClaims } from "@/lib/connectors/number-claims";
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
 * Libère TOUS les numéros Twilio d'un user avant de delete sa row DB.
 * Best-effort : continue même si Twilio renvoie une erreur (le user est
 * supprimé quand même côté DB, l'admin sera juste alerté qu'un release
 * a échoué pour audit manuel).
 *
 * À appeler AVANT le `db.delete(users)` parce que la cascade DB supprime
 * les phone_numbers rows et on perd la liste des SID Twilio à libérer.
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
 * Suppression complète d'un tenant : libère ses numéros Twilio puis
 * delete la row users. Cascade DB nettoie agent_configs / calls /
 * phone_numbers / verifications. payment_orders survive (user_id set null,
 * raw_response nulled first, migration 0079). Events.userId set null (audit kept),
 * AFTER they are scrubbed to ids + codes + numbers (#702, lib/events/scrub.ts):
 * the events follow the calls rows' lifecycle.
 *
 * Retourne le résumé (release count + DB delete OK).
 */
export async function fullyDeleteUser(userId: string): Promise<{
  release: ReleaseSummary;
  email: string | null;
}> {
  const [target] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!target) {
    return { release: { releasedCount: 0, failedCount: 0, errors: [] }, email: null };
  }
  // -1. ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts): the account's
  // e-mail is remembered (keyed hash, per site) BEFORE anything is released
  // or deleted, while the users row is still there to read. Never throws:
  // a failure (no key, a DB error) alerts and the deletion goes on.
  await recordTrialHistory(userId, "deletion");
  // 0. The connector-claim numbers first, through the claim's own release
  // path (lib/connectors/number-claims.ts releaseAccountClaims: provider +
  // LiveKit, claim "released"; a failure stays "releasing" + an admin alert,
  // retried by the connector-numbers cleanup: the claim rows outlive the
  // account). Their phone_numbers rows are gone after it, so step 1 skips them.
  await releaseAccountClaims(userId, "account_deleted");
  // 1. Libère Twilio AVANT le DB delete (sinon les rows phone_numbers
  // disparaissent en cascade et on perd les SID).
  const release = await releaseAllTwilioNumbersFor(userId);
  // 2. #702: the account's EVENTS lose every personal field and their free
  // text BEFORE the users row goes (they outlive it: user_id set null), then
  // the users row (the cascade cleans the rest), in ONE transaction: never an
  // account deleted with its events unscrubbed, nor scrubbed but kept.
  // The account's PAYMENT ORDERS outlive it too (migration 0079: user_id
  // ON DELETE SET NULL): our record of what was paid keeps amount, currency,
  // status, transaction id, plan / period and dates. Their one personal
  // column, raw_response (the provider's payload: card digits, payer name),
  // is nulled here first, in the same transaction.
  // Run again when Postgres stops it for a lock conflict with another
  // transaction (lib/db/retry-lock-conflict.ts): this step only, never 0 or 1.
  await retryOnLockConflict(() =>
    db.transaction(async (tx) => {
      await scrubAccountEvents(tx, userId);
      await tx.update(paymentOrders).set({ rawResponse: null }).where(eq(paymentOrders.userId, userId));
      await tx.delete(users).where(eq(users.id, userId));
    }),
  );
  return { release, email: target.email };
}
