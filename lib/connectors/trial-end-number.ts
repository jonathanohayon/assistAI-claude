// A paused trial's connector number (VP 04/12), SERVER-ONLY: the release at
// the pause, its record, and the ONE predicate the customer is told by.
//
//   - releaseTrialEndedNumbers(userId): the trial-cleanup cron's release of
//     the account's connector-claim numbers when its trial ended unpaid
//     (releaseAccountClaims, re-checking the pause under the account lock).
//     When a release is CONFIRMED, ONE event per account:
//     TRIAL_END_RELEASE_EVENT { claimId } (number-free metadata: the events
//     are tenant-readable through /api/dashboard/events), written by
//     lib/connectors/number-claims.ts releaseClaim → recordTrialEndRelease;
//   - numberReleasedAtPause(userId): true iff the account is paused
//     (trial_paused) AND that event exists. Read by the paused e-mail
//     (app/api/cron/trial-cleanup) and the vox billing page
//     (app/vox-site/[locale]/compte/billing-source.ts). A read error → false
//     (fail-open: never break the page or the e-mail).
// A release that fails at the pause (left "releasing") writes the event LATE,
// when the hourly connector-numbers cleanup's retry succeeds, if the account
// is still paused (VP 04/12): the page then says it; no second e-mail.

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { events, users } from "@/lib/db/schema";
import { TRIAL_PAUSED_STATUS } from "@/lib/trial";

import { releaseAccountClaims, TRIAL_END_RELEASE_EVENT } from "./number-claims";

export { TRIAL_END_RELEASE_EVENT };

/** Releases a paused trial's connector numbers (still paused under the lock); one event when any release is confirmed. */
export async function releaseTrialEndedNumbers(userId: string): Promise<{ released: number; failed: number }> {
  const r = await releaseAccountClaims(userId, "trial_ended", async (tx) => {
    const [row] = await tx.select({ s: users.subscriptionStatus }).from(users).where(eq(users.id, userId)).limit(1);
    return row?.s === TRIAL_PAUSED_STATUS;
  });
  // The event is written by releaseClaim itself (recordTrialEndRelease: once
  // per account, while paused), here and on a LATE release by the cleanup.
  return { released: r.released, failed: r.failed };
}

/** The account is paused AND its connector number was released at the pause. Never throws (false). */
export async function numberReleasedAtPause(userId: string): Promise<boolean> {
  try {
    const [u] = await db.select({ s: users.subscriptionStatus }).from(users).where(eq(users.id, userId)).limit(1);
    if (u?.s !== TRIAL_PAUSED_STATUS) return false;
    const [e] = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.userId, userId), eq(events.event, TRIAL_END_RELEASE_EVENT)))
      .limit(1);
    return !!e;
  } catch {
    return false;
  }
}
