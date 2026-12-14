// The wizard's cost line under « Prendre ce numéro » (VP 14/12): which ONE
// line the account's real state allows, decided on the SERVER from the same
// facts as the claim's entitlement gate (./number-entitlement.ts), never from
// a typed price. The kinds that exist in the code today:
//   "trial" = a RUNNING TRIAL that never reached a purchase (the gate's (b):
//             the claim is entitled). The trial is free and asks for no card
//             (messages/vox: pricing « sans carte »), and its number is
//             released when the trial ends unpaid (./trial-end-number.ts):
//             « Inclus dans votre essai : rien n'est facturé. »
//   "plan"  = an ACTIVE PAID CONNECT PLAN still below
//             CONNECT_PLAN_INCLUDED_NUMBERS (the gate's (a)): « Inclus dans
//             votre offre. » (no account matches it today, see the gate).
// No line (null) for everything else: an admin (the internal purchase test,
// no billing statement); any state the gate refuses (trial number used,
// plan full, no connect plan, inactive: the claim will not buy, so there is
// no cost to state). A paid EXTRA number does not exist (./numbers.ts
// claimNumber refuses extra_number_unavailable: « Paid extras … are B6 »),
// so it has no line either.
import type { NumberCostKind } from "./number-cost-kind";
import { numberEntitlementRefusal, paidConnectPlan, runningTrial, type NumberEntitlementAccount } from "./number-entitlement";

export type { NumberCostKind };

/** Pure: the cost line's kind from the account and its claim counts (the gate's own inputs); null = no line. */
export function numberCostKind(a: NumberEntitlementAccount, counts: { lifetime: number; held: number }, now: Date = new Date()): NumberCostKind | null {
  if (a.role === "admin") return null;
  if (numberEntitlementRefusal(a, counts, now) !== null) return null;
  if (paidConnectPlan(a)) return "plan";
  if (runningTrial(a, now)) return "trial";
  return null;
}

/**
 * SERVER-ONLY: the account's cost kind, read like the claim reads it (the
 * users row + entitlementCounts, the admin fresh trial included). The DB is
 * loaded on first use so the pure part stays importable without one.
 */
export async function loadNumberCostKind(userId: string): Promise<NumberCostKind | null> {
  const [{ db }, { users }, { eq }, { entitlementCounts }] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("./number-entitlement"),
  ]);
  const [account] = await db
    .select({ subscriptionStatus: users.subscriptionStatus, role: users.role, trialEndsAt: users.trialEndsAt, products: users.products, trialRestartedAt: users.trialRestartedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!account) return null;
  return numberCostKind(account, await entitlementCounts(db, userId, account.trialRestartedAt));
}
