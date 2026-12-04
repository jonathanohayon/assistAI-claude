// V9: the server side of the vox billing page. SERVER ONLY.
//
// Reads, all on the server, for the signed-in vox account only (the session,
// through ./account-source; no ?asUserId):
//   - the account row (users: status, trial end, paidUntil, role), the same
//     columns GET /api/dashboard/billing-stats returns;
//   - the trial gate's own count of call seconds (lib/agent/session-config/
//     trial-gate.ts signupTrialSecondsUsed: the one the gate refuses calls on);
//   - the account's paid orders (payment_orders status "paid", newest first,
//     the same rows billing-stats lists as payments);
//   - the connectors page (./account-source) and the catalogue row
//     (../pricing-source).
// PRODUCT_ORDERS reaches the page only as V2's boolean (voxOrdersOn).
import { voxPlanState, type VoxBillingAccount, type VoxPayment, type VoxPlanState } from "@/components/vox/billing";
import type { VoxLocale } from "@/components/vox/locales";
import type { VoxPricing } from "@/components/vox/pricing";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";
import { firstConnectorId, type FirstConnectorRow } from "@/lib/connectors/first-connector";
import { redirect } from "next/navigation";

import { loadVoxPricing, voxOrdersOn } from "../pricing-source";
import { defaultVoxAccountDeps, loadVoxAccount, type VoxAccountData, type VoxAccountDeps } from "./account-source";

export type VoxBillingDeps = VoxAccountDeps & {
  loadAccount: (userId: string) => Promise<VoxBillingAccount | null>;
  trialSecondsUsed: (userId: string) => Promise<number>;
  loadPayments: (userId: string) => Promise<VoxPayment[]>;
  /** The account's connector rows (id, created_at, deleted_at): the input of firstConnectorId. */
  loadConnectorRows: (userId: string) => Promise<FirstConnectorRow[]>;
  loadPricing: () => Promise<VoxPricing | null>;
  now: () => Date;
};

/** The real dependencies, loaded on first use (tests inject their own). */
export async function defaultVoxBillingDeps(): Promise<VoxBillingDeps> {
  const [account, { db }, { users, paymentOrders, connectors }, { and, desc, eq }, { signupTrialSecondsUsed }] = await Promise.all([
    defaultVoxAccountDeps(),
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("@/lib/agent/session-config/trial-gate"),
  ]);
  return {
    ...account,
    loadAccount: async (userId) => {
      const [u] = await db
        .select({ subscriptionStatus: users.subscriptionStatus, trialEndsAt: users.trialEndsAt, paidUntil: users.paidUntil, role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      if (!u) return null;
      return {
        subscriptionStatus: u.subscriptionStatus,
        trialEndsAt: u.trialEndsAt ? u.trialEndsAt.toISOString() : null,
        paidUntil: u.paidUntil ? u.paidUntil.toISOString() : null,
        role: u.role ?? null,
      };
    },
    trialSecondsUsed: signupTrialSecondsUsed,
    loadPayments: async (userId) => {
      const rows = await db
        .select({
          id: paymentOrders.id,
          paidAt: paymentOrders.paidAt,
          createdAt: paymentOrders.createdAt,
          amount: paymentOrders.expectedAmount,
          currency: paymentOrders.currency,
          period: paymentOrders.period,
        })
        .from(paymentOrders)
        .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "paid")))
        .orderBy(desc(paymentOrders.paidAt))
        .limit(50);
      return rows.map((r) => ({ ...r, paidAt: r.paidAt ? r.paidAt.toISOString() : null, createdAt: r.createdAt.toISOString() }));
    },
    // The rows the delete lock reads, in ITS order (ORDER BY created_at, id: the database
    // decides, at microsecond precision); soft-deleted included, firstConnectorId skips them.
    loadConnectorRows: (userId) =>
      db
        .select({ id: connectors.id, deletedAt: connectors.deletedAt })
        .from(connectors)
        .where(eq(connectors.userId, userId))
        .orderBy(connectors.createdAt, connectors.id),
    loadPricing: () => loadVoxPricing(),
    now: () => new Date(),
  };
}

export type VoxBillingData = {
  account: VoxAccountData;
  plan: VoxPlanState;
  pricing: VoxPricing | null;
  ordersOn: boolean;
  payments: VoxPayment[];
  /** The included agent: the server's first connector (firstConnectorId), null with no connector row. */
  firstConnectorId: string | null;
};

/** Session → account row, trial count, connectors, catalogue, paid orders. A vanished account: back to sign-in. */
export async function loadVoxBilling(locale: VoxLocale, deps: VoxBillingDeps): Promise<VoxBillingData> {
  const account = await loadVoxAccount(locale, deps);
  const row = await deps.loadAccount(account.userId);
  if (!row) redirect(SIGN_IN_PATH.vox(locale));
  // The trial count is read only while the trial gate could apply (as the gate does).
  const inTrial = row.subscriptionStatus === "trialing" || row.subscriptionStatus === "trial_paused";
  const [seconds, pricing, payments, rows] = await Promise.all([
    inTrial ? deps.trialSecondsUsed(account.userId) : 0,
    deps.loadPricing(),
    deps.loadPayments(account.userId),
    deps.loadConnectorRows(account.userId),
  ]);
  return { account, plan: voxPlanState(row, seconds, deps.now()), pricing, ordersOn: voxOrdersOn(deps.env), payments, firstConnectorId: firstConnectorId(rows) };
}
