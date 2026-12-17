// THE ADMIN'S FRESH TRIAL (ONE TRIAL PER VERIFIED E-MAIL, VP 05/12), SERVER-ONLY.
// POST /api/admin/users/[userId]/fresh-trial: the escape hatch for a
// returning e-mail the founder wants to let in again. ONE transaction, under
// the account lock:
//   - the account must be a non-admin TRIAL account (trialing or
//     trial_paused): a paid / canceled one is never flipped back to a trial;
//   - its trial restarts with TODAY's length (signupTrialEndsAt of its site),
//     the trial warning re-armed, the per-product trials restarted from now;
//   - users.trial_restarted_at = now: #554's number entitlement counts the
//     trial's lifetime from it (lib/connectors/number-entitlement.ts
//     entitlementCounts: ONE more number) and so does the trial MINUTES
//     count (lib/agent/session-config/trial-gate.ts signupTrialSecondsUsed);
//   - the event trial_override_granted is written IN the transaction (the
//     audit trail; nothing reads it back);
//   - a DEFERRED account (the history could not be asked at verification,
//     lib/trial-history.ts): its marker trial_deferred_at / _cause is
//     CLEARED in the same UPDATE: this is how an admin starts its trial.
// trial_history is untouched: the e-mail stays remembered.

import { sql } from "drizzle-orm";

import { signupTrialProducts } from "@/lib/auth/provision-tenant";
import { db } from "@/lib/db";
import { accountProductTrials, events, users } from "@/lib/db/schema";
import { scrubbedEventRow } from "@/lib/event-pii";
import type { Door } from "@/lib/door-values";
import { productTrialWindow } from "@/lib/product-trials";
import { signupTrialEndsAt } from "@/lib/trial";
import { freshTrialSite } from "@/lib/trial-override-rule";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

export type FreshTrialResult =
  | { status: 200; body: { ok: true; trialEndsAt: string } }
  | { status: 404; body: { error: "user_not_found" } }
  | { status: 409; body: { error: "not_a_trial_account" } };

/** The audit event of a fresh trial (target = the account). */
export const TRIAL_OVERRIDE_EVENT = "trial_override_granted";

/** db itself (the route) or a test's fake: only its .transaction is used. */
type FreshTrialRunner = Pick<typeof db, "transaction">;

export async function grantFreshTrial(
  userId: string,
  adminId: string,
  env: Record<string, string | undefined> = process.env,
  runner: FreshTrialRunner = db,
): Promise<FreshTrialResult> {
  return runner.transaction(async (tx) => {
    const [u] = rowsOf(
      (await tx.execute(sql`SELECT id, site, door, role, subscription_status FROM users WHERE id = ${userId} FOR UPDATE`)) as Rows,
    ) as { id: string; site: string; door: string | null; role: string | null; subscription_status: string }[];
    if (!u) return { status: 404, body: { error: "user_not_found" } } as const;
    const site = freshTrialSite({ role: u.role, subscriptionStatus: u.subscription_status, site: u.site });
    if (!site) return { status: 409, body: { error: "not_a_trial_account" } } as const;
    const now = new Date();
    const trialEndsAt = signupTrialEndsAt(site, now);
    await tx
      .update(users)
      // trial_restarted_at on the DATABASE clock (as calls / claims created_at):
      // the trial minutes and the number lifetime count from it.
      .set({ subscriptionStatus: "trialing", trialEndsAt, trialWarningSentAt: null, trialRestartedAt: sql`now()`, trialDeferredAt: null, trialDeferredCause: null })
      .where(sql`${users.id} = ${u.id}`);
    const door: Door | null = u.door === "reception" || u.door === "sales" || u.door === "connect" ? u.door : null;
    await tx.delete(accountProductTrials).where(sql`${accountProductTrials.userId} = ${u.id}`);
    for (const product of signupTrialProducts(site, door, env)) {
      await tx.insert(accountProductTrials).values({ userId: u.id, product, ...productTrialWindow(now, product) });
    }
    // Inside the transaction, through the same PII scrub as logEvent (it
    // was a direct insert that skipped it until W1).
    await tx.insert(events).values(
      scrubbedEventRow({
        level: "info",
        source: "admin",
        event: TRIAL_OVERRIDE_EVENT,
        message: `Admin ${adminId} granted a fresh trial to ${u.id}`,
        userId: u.id,
        metadata: { by: adminId, trialEndsAt: trialEndsAt.toISOString() },
      }),
    );
    return { status: 200, body: { ok: true, trialEndsAt: trialEndsAt.toISOString() } } as const;
  });
}
