// THE NUMBER RULE, SERVER-ONLY: may this account take a number for this agent?
// One rule, two callers:
//   - claimNumber (./numbers.ts) asks it inside its transaction, under the
//     account lock: it DECIDES;
//   - numberAvailability (./number-availability.ts) asks it on plain reads, no
//     lock: it only INFORMS the page.
// Not here, because only a claim has them: the offer, the replay of a key, the
// rate limit, « this very number is taken ». The daily cap's count is each
// caller's (the claim's holds the advisory lock); capRefuses is shared.
//
// In order: the site (leads: never), the account's status, the agent
// (attachTargetRefusal), a purchase already in flight for it, the slots
// (canAddConnector over the account's OTHER agents), the paid extra (B6), the
// number entitlement. A FREE UNLIMITED vox account (lib/free-unlimited.ts)
// passes the slots, the paid extra and the entitlement up to the paid limit.

import { and, eq, inArray } from "drizzle-orm";

import { numberRouteRefused } from "@/lib/admin/account-site-rules";
import { connectorNumberClaims, users } from "@/lib/db/schema";
import { voxFreeUnlimited } from "@/lib/free-unlimited";

import { claimForConnectorWhere } from "./claim-connector";
import { canAddConnector, connectorsInTrial, maxConnectors } from "./entitlement";
import type { ConnectorLimits } from "./limits";
import { unattachedClaimCount } from "./number-claims";
import { CONNECT_PLAN_INCLUDED_NUMBERS, entitlementCounts, numberEntitlementRefusal, numbersHeld, paidConnectPlan, type NumberEntitlementRefusal } from "./number-entitlement";
import { PAID_EXTRA_NUMBER_BUILT } from "./paid-extra-number";
import type { CanAddConnectorReason } from "./types";
import { claimTarget, connectorSlotsUsed, type Reader } from "./write";

/** The users columns the rule reads. */
export const NUMBER_RULE_ACCOUNT_PICK = {
  subscriptionStatus: users.subscriptionStatus,
  role: users.role,
  site: users.site,
  trialEndsAt: users.trialEndsAt,
  paidUntil: users.paidUntil,
  products: users.products,
  trialRestartedAt: users.trialRestartedAt,
} as const;

export type NumberRuleAccount = {
  subscriptionStatus: string;
  role: string | null;
  site: string;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  products: unknown;
  trialRestartedAt: Date | null;
};

export type AttachRefusal = "not_found" | "number_wrong_site" | "connector_has_number";
export type NumberRuleRefusal =
  | "wrong_site"
  | "account_inactive"
  | AttachRefusal
  | "claim_in_progress"
  | CanAddConnectorReason
  | "extra_number_unavailable"
  | NumberEntitlementRefusal;

/**
 * Whether this connector may receive the claimed number, in order: missing,
 * another user's, or soft-deleted → not_found (never an oracle on another
 * account's ids); its site ≠ the claimer's → number_wrong_site (a vox number
 * never serves a reception account, or the reverse; a connector's site is its
 * owner's users.site, so this is defence in depth behind the ownership check);
 * already numbered → connector_has_number. Pure.
 */
export function attachRefusal(
  c: { userId: string; ownerSite: string; deletedAt: Date | null; phoneNumberId: string | null } | null,
  claimer: { userId: string; site: string },
): AttachRefusal | null {
  if (!c || c.userId !== claimer.userId || c.deletedAt !== null) return "not_found";
  if (c.ownerSite !== claimer.site) return "number_wrong_site";
  if (c.phoneNumberId !== null) return "connector_has_number";
  return null;
}

/** The account itself, before any agent is looked at. Pure. */
export function accountRefusal(account: NumberRuleAccount): NumberRuleRefusal | null {
  // SITE10: a leads account never gets a number (an inbound route).
  if (numberRouteRefused(account.site)) return "wrong_site";
  if (account.role !== "admin" && !["active", "trialing"].includes(account.subscriptionStatus)) return "account_inactive";
  return null;
}

/** This agent: its owner, its site, its number, a purchase in flight for it. */
export async function agentRefusal(r: Reader, account: NumberRuleAccount, t: { userId: string; connectorId: string }): Promise<NumberRuleRefusal | null> {
  const target = attachRefusal(await claimTarget(r, t.connectorId), { userId: t.userId, site: account.site });
  if (target) return target;
  const [inFlight] = await r
    .select({ id: connectorNumberClaims.id })
    .from(connectorNumberClaims)
    .where(and(eq(connectorNumberClaims.userId, t.userId), inArray(connectorNumberClaims.status, ["pending", "unknown"]), claimForConnectorWhere(t.connectorId)))
    .limit(1);
  return inFlight ? "claim_in_progress" : null;
}

/** One more number for ANY live numberless agent of the account: the slots, the paid extra, the entitlement. */
export async function oneMoreRefusal(r: Reader, account: NumberRuleAccount, userId: string, limits: ConnectorLimits): Promise<NumberRuleRefusal | null> {
  const freeUnlimited = voxFreeUnlimited(account);
  const slots = { subscriptionStatus: account.subscriptionStatus, role: account.role, site: account.site, freeUnlimited };
  // The target connector already holds its slot (B4's create counted it):
  // count the OTHERS, as B5 counts the slots used before a new number.
  const others = (await connectorSlotsUsed(r, userId)) - 1 + (await unattachedClaimCount(r, userId));
  // The number a paid connect plan includes is counted on the numbers HELD,
  // not on the agents: two agents and no number (the trial's was given back,
  // or an expired account's after 30 days) = one number, on either agent.
  const includedDue = others >= 1 && paidConnectPlan(account) && (await numbersHeld(r, userId)) < CONNECT_PLAN_INCLUDED_NUMBERS;
  const can = canAddConnector(slots, others, limits);
  if (!can.ok && !(includedDue && can.reason === "orders_closed")) return can.reason!;
  // Paid extras (a 2nd number on a paid account) are B6: never bought here.
  // An ADMIN account is internal (the real purchase test): past the first
  // only where canAddConnector already let it (PRODUCT_ORDERS admin / on,
  // and the paid limit). A free unlimited vox account orders nothing.
  if (!PAID_EXTRA_NUMBER_BUILT && !connectorsInTrial(account) && others >= 1 && !includedDue && account.role !== "admin" && !freeUnlimited) return "extra_number_unavailable";
  // THE NUMBER ENTITLEMENT (./number-entitlement.ts): a paid connect plan
  // with room, a running trial that never reached a purchase, or a free
  // unlimited vox account below the paid limit.
  const counts = await entitlementCounts(r, userId, account.trialRestartedAt);
  return numberEntitlementRefusal({ ...account, ...(freeUnlimited ? { freeUnlimitedMax: maxConnectors(slots, limits) } : {}) }, counts);
}

/** null = allowed (the daily cap and the number itself aside). `r`: the claim's transaction, or the pool. */
export async function numberRuleRefusal(
  r: Reader,
  account: NumberRuleAccount,
  t: { userId: string; connectorId: string },
  limits: ConnectorLimits,
): Promise<NumberRuleRefusal | null> {
  return accountRefusal(account) ?? (await agentRefusal(r, account, t)) ?? (await oneMoreRefusal(r, account, t.userId, limits));
}

/** The global daily cap: `recent` purchases started in the last 24 h; an admin account is counted, never blocked. */
export function capRefuses(recent: number, cap: number, role: string | null): boolean {
  return recent >= cap && role !== "admin";
}
