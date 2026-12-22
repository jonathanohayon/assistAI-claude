// The wizard's cost line under « Prendre ce numéro » (VP 14/12): which ONE
// line the account's real state allows, decided on the SERVER from the same
// facts as the claim's entitlement gate (./number-entitlement.ts), never from
// a typed price. The kinds that exist in the code today:
//   "trial" = a RUNNING TRIAL that never reached a purchase (the gate's (b):
//             the claim is entitled). The trial is free and asks for no card
//             (messages/vox: pricing « sans carte »), and its number is
//             released when the trial ends unpaid (./trial-end-number.ts):
//             « Inclus dans votre essai : rien n'est facturé. »
//   ("plan" is also a FREE UNLIMITED vox account's line, lib/free-unlimited.ts.)
//   "plan"  = an ACTIVE PAID CONNECT PLAN still below
//             CONNECT_PLAN_INCLUDED_NUMBERS (the gate's (a)): « Inclus dans
//             votre offre. » (no account matches it today, see the gate).
// No line (null) for everything else: an admin (the internal purchase test,
// no billing statement); any state the gate refuses (trial number used,
// plan full, no connect plan, inactive: the claim will not buy, so there is
// no cost to state). A paid EXTRA number does not exist (./numbers.ts
// claimNumber refuses extra_number_unavailable: « Paid extras … are B6 »),
// so it has no line either.
//
// THE GATE AT PAGE LOAD (VP 14/12, numberClaimGate): the claim's own two
// account checks, in the claim's order (./numbers.ts claimNumber): a
// non-admin account neither active nor trialing → account_inactive; then
// numberEntitlementRefusal. The wizard starts step 3 blocked with it (no
// proposal, no list). A courtesy: the claim's 409 stays the authority.
import { voxFreeUnlimited } from "@/lib/free-unlimited";

import { maxConnectors } from "./entitlement";
import { defaultConnectorLimits } from "./limits";
import type { NumberCostKind, NumberGateRefusal, NumberStanding } from "./number-cost-kind";
import { numberEntitlementRefusal, paidConnectPlan, runningTrial, type NumberEntitlementAccount } from "./number-entitlement";

export type { NumberCostKind, NumberGateRefusal, NumberStanding };

/** Pure: the claim gate's refusal for this account (admin excluded, as the claim does); null = entitled. */
export function numberClaimGate(a: NumberEntitlementAccount, counts: { lifetime: number; held: number }, now: Date = new Date()): NumberGateRefusal | null {
  if (a.role === "admin") return null;
  if (a.subscriptionStatus !== "active" && a.subscriptionStatus !== "trialing") return "account_inactive";
  return numberEntitlementRefusal(a, counts, now);
}

/** Pure: the cost line's kind from the account and its claim counts (the gate's own inputs); null = no line. */
export function numberCostKind(a: NumberEntitlementAccount, counts: { lifetime: number; held: number }, now: Date = new Date()): NumberCostKind | null {
  if (a.role === "admin") return null;
  if (numberEntitlementRefusal(a, counts, now) !== null) return null;
  if (a.freeUnlimitedMax !== undefined || paidConnectPlan(a)) return "plan";
  if (runningTrial(a, now)) return "trial";
  return null;
}

/** Pure: the cost kind and the gate's refusal from the same facts (never both set). */
export function numberStanding(a: NumberEntitlementAccount, counts: { lifetime: number; held: number }, now: Date = new Date()): NumberStanding {
  const refusal = numberClaimGate(a, counts, now);
  return { cost: refusal === null ? numberCostKind(a, counts, now) : null, refusal };
}

/** The facts the gate reads for one account, as the claim reads them (the admin number-standing block shows them). */
export type NumberStandingFacts = {
  role: string | null;
  subscriptionStatus: string;
  site: string;
  trialEndsAt: Date | null;
  trialRestartedAt: Date | null;
  /**
   * VP 17/12: the trial is DEFERRED (users.trial_deferred_at / _cause: the
   * trial history could not be asked at verification), « essai différé »;
   * the fresh-trial button starts it. { cause } | null. Optional for pure
   * callers; the loader always sets it.
   */
  trialDeferred?: { cause: "key_missing" | "lookup_failed" } | null;
  /** entitlementCounts: lifetime = since trial_restarted_at when set; held = now. */
  counts: { lifetime: number; held: number };
  /** numberStanding from the SAME facts (the gate's verdict and the cost line). */
  standing: NumberStanding;
};

/**
 * SERVER-ONLY: the users row + entitlementCounts (the admin fresh trial
 * included), the ONE read behind loadNumberStanding and
 * loadAdminNumberStanding. The DB is loaded on first use so the pure part
 * stays importable without one. A vanished account → null.
 */
async function readNumberStandingFacts(userId: string, now: Date): Promise<NumberStandingFacts | null> {
  const [{ db }, { users }, { eq }, { entitlementCounts }, { trialDeferredFrom }, { getCatalogueRow }] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("./number-entitlement"),
    import("@/lib/trial-history"),
    import("@/lib/products"),
  ]);
  const [account] = await db
    .select({
      subscriptionStatus: users.subscriptionStatus,
      role: users.role,
      trialEndsAt: users.trialEndsAt,
      products: users.products,
      paidUntil: users.paidUntil,
      trialRestartedAt: users.trialRestartedAt,
      site: users.site,
      trialDeferredAt: users.trialDeferredAt,
      trialDeferredCause: users.trialDeferredCause,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!account) return null;
  const counts = await entitlementCounts(db, userId, account.trialRestartedAt);
  // As the claim's rule (./number-rule.ts): a free unlimited vox account may hold up to the paid agent limit.
  const freeUnlimited = voxFreeUnlimited(account);
  const max = freeUnlimited ? { freeUnlimitedMax: maxConnectors({ ...account, freeUnlimited }, (await getCatalogueRow()).connectorLimits ?? defaultConnectorLimits()) } : {};
  return {
    role: account.role,
    subscriptionStatus: account.subscriptionStatus,
    site: account.site,
    trialEndsAt: account.trialEndsAt,
    trialRestartedAt: account.trialRestartedAt,
    trialDeferred: trialDeferredFrom(account),
    counts,
    standing: numberStanding({ ...account, ...max }, counts, now),
  };
}

/**
 * SERVER-ONLY: the account's cost kind and the gate's refusal, read like the
 * claim reads them. A vanished account → neither.
 */
export async function loadNumberStanding(userId: string): Promise<NumberStanding> {
  return (await readNumberStandingFacts(userId, new Date()))?.standing ?? { cost: null, refusal: null };
}

/**
 * SERVER-ONLY, ADMIN VIEW (/admin/users/[userId]/agent, behind
 * requireAdminPage): the same read as loadNumberStanding with the facts
 * behind it (role, status, trial dates, the claim counts). null = no account.
 */
export async function loadAdminNumberStanding(userId: string, now: Date = new Date()): Promise<NumberStandingFacts | null> {
  return readNumberStandingFacts(userId, now);
}
