// The NUMBER ENTITLEMENT gate (VP 04/12), SERVER-ONLY: a connector-number
// purchase is allowed only when the account is entitled to ONE MORE number.
// Checked inside claimNumber's transaction, under the account lock (the users
// row FOR UPDATE, lib/connectors/numbers.ts), so two parallel claims of one
// account are serialised: the second sees the first's "pending" row.
//
// Entitled, in order:
//   - an ADMIN-role account: today's behaviour, no entitlement check (its
//     slots stay canAddConnector's, it is counted by the daily cap but never
//     blocked by it): the internal purchase test;
//   - a FREE UNLIMITED vox account (`freeUnlimitedMax`, lib/free-unlimited.ts,
//     set by the caller): the numbers it HOLDS stay below that maximum (the
//     paid agent limit), whatever its plan record says, else 409
//     number_entitlement_plan_full;
//   - (a) an ACTIVE PAID CONNECT PLAN (paidConnectPlan): subscription_status
//     "active" AND users.products' BASE is "connect". It includes
//     CONNECT_PLAN_INCLUDED_NUMBERS number(s); the numbers it HOLDS now
//     (heldNumbersSql) must stay below that, else 409
//     number_entitlement_plan_full. TODAY NO ACCOUNT MATCHES IT: a connect
//     base cannot be ordered (lib/order-lines.ts BASE_PLAN_KEY maps only the
//     two reception products; planKeyForBase("connect") is null, so the order
//     is refused 409 product_unavailable) and nothing else writes that base.
//     A connect ADD-ON on a reception plan is NOT a connect plan;
//   - (b) a RUNNING TRIAL (subscription_status "trialing", trial_ends_at
//     unset or in the future) whose account has NEVER reached a purchase
//     (lifetimePurchasesSql = 0), else 409 number_entitlement_trial_used. A
//     trialing account whose end date passed (the cron has not paused it
//     yet) → 409 account_inactive, as a paused one.
//   - anything else (e.g. an active account on a reception plan, connect
//     add-on or not) → 409 number_entitlement_none.
// Inactive accounts (trial_paused, canceled, …) are refused before this gate
// (409 account_inactive), unchanged.
//
// LIFETIME (trialLifetimeSql) = every connector_number_claims row of the
// account that REACHED A PURCHASE:
//   pending   → a purchase in flight;
//   unknown   → the purchase's answer was lost (it may have been bought);
//   active / releasing / released → bought (released: bought then given back);
//   failed WITH a provider SID whose release is NOT confirmed (released_at
//               NULL) → bought, rolled back, maybe still billed.
// Not counted (VP 04/12): failed WITHOUT a SID (nothing bought), and failed
// WITH a SID whose release is CONFIRMED (released_at set: our own rollback,
// the customer may try again). The daily cap still counts the latter
// (purchaseReachedSql). A delete + recreate never grants a second trial
// number: the released claim still counts. An ADMIN'S FRESH TRIAL
// (users.trial_restarted_at, POST /api/admin/users/[userId]/fresh-trial)
// counts the lifetime from its time only (entitlementCounts): ONE more number.
// The rows are never deleted (user_id is not a
// foreign key: they even outlive the account).

import { and, eq, gt, sql, type SQL } from "drizzle-orm";

import type { db } from "@/lib/db";
import { connectorNumberClaims, phoneNumbers } from "@/lib/db/schema";
import { parseProductsRecord } from "@/lib/product-entitlement";

/** The numbers an active paid connect plan includes. */
export const CONNECT_PLAN_INCLUDED_NUMBERS = 1;

export type NumberEntitlementRefusal =
  | "number_entitlement_plan_full"
  | "number_entitlement_trial_used"
  | "number_entitlement_none"
  | "account_inactive";

export type NumberEntitlementAccount = {
  subscriptionStatus: string;
  role: string | null;
  trialEndsAt: Date | null;
  products: unknown;
  /** Set only for a free unlimited vox account: the numbers it may hold. */
  freeUnlimitedMax?: number;
};

/** SQL: this claim row reached a purchase (the daily cap; the trial lifetime is trialLifetimeSql). */
export function purchaseReachedSql(): SQL {
  const C = connectorNumberClaims;
  return sql`(${C.status} IN ('pending', 'unknown', 'active', 'releasing', 'released') OR (${C.status} = 'failed' AND ${C.twilioSid} <> ''))`;
}

/**
 * SQL: this claim row uses up a TRIAL's one number (VP 04/12): every row that
 * reached a purchase, EXCEPT a failed one whose release is CONFIRMED (a
 * rollback / reconciliation released it at the provider: recorded as
 * released_at set on the failed row). It still counts for the daily cap
 * (purchaseReachedSql). An unknown one, or a failed-with-SID not yet
 * released (released_at NULL), DOES count.
 */
export function trialLifetimeSql(): SQL {
  const C = connectorNumberClaims;
  return sql`(${C.status} IN ('pending', 'unknown', 'active', 'releasing', 'released') OR (${C.status} = 'failed' AND ${C.twilioSid} <> '' AND ${C.releasedAt} IS NULL))`;
}

/** SQL: this claim row is a number the account HOLDS now (a paid plan's included count). */
export function heldNumberSql(): SQL {
  return sql`${connectorNumberClaims.status} IN ('pending', 'unknown', 'active', 'releasing')`;
}

/** An active paid CONNECT plan: active + users.products' base "connect" (no account today). */
export function paidConnectPlan(a: Pick<NumberEntitlementAccount, "subscriptionStatus" | "products">): boolean {
  return a.subscriptionStatus === "active" && parseProductsRecord(a.products)?.base === "connect";
}

/** A running trial: trialing and not past its end date. */
export function runningTrial(a: Pick<NumberEntitlementAccount, "subscriptionStatus" | "trialEndsAt">, now: Date): boolean {
  return a.subscriptionStatus === "trialing" && (a.trialEndsAt === null || a.trialEndsAt.getTime() > now.getTime());
}

/**
 * The gate's decision, pure. `lifetime` = the account's claims that reached a
 * purchase; `held` = the numbers it holds now. null = entitled.
 */
export function numberEntitlementRefusal(
  a: NumberEntitlementAccount,
  counts: { lifetime: number; held: number },
  now: Date = new Date(),
): NumberEntitlementRefusal | null {
  if (a.role === "admin") return null;
  if (a.freeUnlimitedMax !== undefined) return counts.held >= a.freeUnlimitedMax ? "number_entitlement_plan_full" : null;
  if (paidConnectPlan(a)) return counts.held >= CONNECT_PLAN_INCLUDED_NUMBERS ? "number_entitlement_plan_full" : null;
  if (a.subscriptionStatus === "trialing") {
    if (!runningTrial(a, now)) return "account_inactive";
    return counts.lifetime >= 1 ? "number_entitlement_trial_used" : null;
  }
  return "number_entitlement_none";
}

/**
 * The account's lifetime purchases and the numbers it holds now (read inside
 * the claim's transaction). `trialRestartedAt` = users.trial_restarted_at
 * (the latest admin fresh trial, the claim's locked row): when set, the
 * lifetime counts only claims created after it (ONE more number); NULL = the
 * query is exactly the one before (no extra clause).
 */
export async function entitlementCounts(
  r: Pick<typeof db, "select">,
  userId: string,
  trialRestartedAt: Date | null = null,
): Promise<{ lifetime: number; held: number }> {
  const C = connectorNumberClaims;
  const lifetimeWhere = trialRestartedAt ? sql`${trialLifetimeSql()} AND ${gt(C.createdAt, trialRestartedAt)}` : trialLifetimeSql();
  const [row] = await r
    .select({
      lifetime: sql<number>`count(*) FILTER (WHERE ${lifetimeWhere})`,
      held: sql<number>`count(*) FILTER (WHERE ${heldNumberSql()})`,
    })
    .from(C)
    .where(and(eq(C.userId, userId)));
  return { lifetime: Number(row?.lifetime ?? 0), held: Number(row?.held ?? 0) };
}

/**
 * Every number the account holds now: its held claims, plus its phone_numbers
 * rows no held claim stands for (a number an admin attached).
 */
export async function numbersHeld(r: Pick<typeof db, "select">, userId: string): Promise<number> {
  const C = connectorNumberClaims;
  const { held } = await entitlementCounts(r, userId);
  const [row] = await r
    .select({ n: sql<number>`count(*)` })
    .from(phoneNumbers)
    .where(
      and(
        eq(phoneNumbers.userId, userId),
        sql`NOT EXISTS (SELECT 1 FROM ${C} WHERE ${C.userId} = ${phoneNumbers.userId} AND ${heldNumberSql()} AND (${C.phoneNumberId} = ${phoneNumbers.id} OR ${C.e164} = ${phoneNumbers.phoneNumber}))`,
      ),
    );
  return held + Number(row?.n ?? 0);
}
