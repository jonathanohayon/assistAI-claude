// V9: the server side of the vox billing page. SERVER ONLY.
//
// Reads, all on the server, for the signed-in vox account only (the session,
// through ./account-source; no ?asUserId):
//   - the account row (users: status, trial end, paidUntil, role, site), the
//     same columns GET /api/dashboard/billing-stats returns;
//   - the trial gate's own count of call seconds (lib/agent/session-config/
//     trial-gate.ts signupTrialSecondsUsed: the one the gate refuses calls on);
//   - the account's paid orders (payment_orders status "paid", newest first,
//     the same rows billing-stats lists as payments);
//   - the connectors page (./account-source) and the catalogue row
//     (lib/products.ts getCatalogueRow, read ONCE per request: the prices
//     through components/vox/pricing.ts, the connector limits exactly as the
//     create route reads them, lib/connectors/write.ts createConnector);
//   - the period's usage (lib/products-usage.ts accountUsageByProduct, with
//     the inputs GET /api/dashboard/billing-stats passes it).
// The agent limit shown is the server's own decision for THIS account
// (lib/connectors/entitlement.ts maxConnectors: the trial cap while the
// sign-up trial gate applies, else the paid cap).
// Two minute facts, never merged: the trial line reads lib/trial.ts
// TRIAL_SECONDS_LIMIT (= TRIAL_MINUTES_INCLUDED × 60, the cap the call path
// enforces, via voxPlanState); "Ce qui est inclus" reads the catalogue's
// connect.EUR.minutes (what the PAID plan includes, via VoxPricing.minutes).
// PRODUCT_ORDERS reaches the page only as V2's boolean (voxOrdersOn).
// The support contacts: the VOX_SUPPORT_EMAIL env, read from deps.env by
// lib/vox-support-email.ts (null while unset or invalid), turned into a
// mailto by voxSupportHref; the WhatsApp link, built from deps.env by
// lib/support-contact.ts (the SUPPORT_WHATSAPP env, the vox greeting).
import { voxPlanState, voxUsage, type VoxBillingAccount, type VoxPayment, type VoxPlanState, type VoxUsage } from "@/components/vox/billing";
import type { VoxLocale } from "@/components/vox/locales";
import { voxPricing, type VoxPricing } from "@/components/vox/pricing";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";
import { connectorsInTrial, maxConnectors } from "@/lib/connectors/entitlement";
import { firstConnectorId, type FirstConnectorRow } from "@/lib/connectors/first-connector";
import { defaultConnectorLimits, type ConnectorLimits } from "@/lib/connectors/limits";
import { expiredGraceState, expiredGraceView, type ExpiredGraceView } from "@/lib/expired-grace";
import { voxOrderOffer, type VoxOrderOffer } from "@/lib/order-lines";
import type { CatalogueRow } from "@/lib/product-catalogue-row";
import type { TrialDeferred } from "@/lib/trial-history";
import { TRIAL_DURATION_MS, TRIAL_MINUTES_INCLUDED } from "@/lib/trial";
import type { UsageByProduct } from "@/lib/usage-by-product";
import { supportWhatsappUrl } from "@/lib/support-contact";
import { voxSupportEmail } from "@/lib/vox-support-email";
import { redirect } from "next/navigation";

import { extraAgentOrderable, voxOrdersOn } from "../pricing-source";
import { defaultVoxAccountDeps, loadVoxAccount, type VoxAccountData, type VoxAccountDeps } from "./account-source";

export type VoxBillingDeps = VoxAccountDeps & {
  loadAccount: (userId: string) => Promise<VoxBillingAccount | null>;
  trialSecondsUsed: (userId: string) => Promise<number>;
  loadPayments: (userId: string) => Promise<VoxPayment[]>;
  /** The account's connector rows (id, created_at, deleted_at): the input of firstConnectorId. */
  loadConnectorRows: (userId: string) => Promise<FirstConnectorRow[]>;
  loadPricing: () => Promise<VoxPricing | null>;
  /** The catalogue's connector limits ({ trial, paid }); null when the row could not be read. */
  loadConnectorLimits: () => Promise<ConnectorLimits | null>;
  /** The period's per-product usage (billing-stats usageByProduct); null without a products record or on a failed read. */
  loadUsage: (userId: string) => Promise<UsageByProduct | null>;
  /** The vox support address; tests inject one. Omitted = voxSupportEmail(deps.env) (the VOX_SUPPORT_EMAIL env). */
  supportEmail?: string | null;
  /** The support WhatsApp link; tests inject one. Omitted = supportWhatsappUrl("vox", locale, deps.env) (the SUPPORT_WHATSAPP env). */
  supportUrl?: string | null;
  /** Where the sign-up trial stops. Omitted = lib/trial.ts (voxTrialTerms); tests inject other values. */
  trialTerms?: VoxTrialTerms;
  /**
   * VP 04/12: paused AND its agent number released at the pause
   * (lib/connectors/trial-end-number.ts numberReleasedAtPause, the paused
   * e-mail's own predicate). Omitted = false.
   */
  loadNumberReleasedAtPause?: (userId: string) => Promise<boolean>;
  /** B1: the account's newest order still waiting for its payment (pending, not expired at `now`). Omitted = none. */
  loadPendingOrder?: (userId: string, now: Date) => Promise<{ createdAt: string } | null>;
  /** Can an extra agent be bought? Omitted = extraAgentOrderable(deps.env); tests inject the day it can. */
  extraOrderable?: boolean;
  now: () => Date;
};

export type VoxTrialTerms = { minutes: number; days: number };

/**
 * The sign-up trial's stops, from lib/trial.ts: TRIAL_MINUTES_INCLUDED (the
 * call path's cap, TRIAL_SECONDS_LIMIT) and TRIAL_DURATION_MS (the length
 * computeTrialEndsAt writes into users.trial_ends_at, which the gate checks).
 */
export function voxTrialTerms(): VoxTrialTerms {
  return { minutes: TRIAL_MINUTES_INCLUDED, days: Math.round(TRIAL_DURATION_MS / (24 * 60 * 60 * 1000)) };
}

/** The real dependencies, loaded on first use (tests inject their own). */
export async function defaultVoxBillingDeps(): Promise<VoxBillingDeps> {
  const [account, { db }, { users, paymentOrders, connectors }, { and, desc, eq, gt }, { signupTrialSecondsUsedById }, { getCatalogueRow }, { numberReleasedAtPause }] = await Promise.all([
    defaultVoxAccountDeps(),
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("@/lib/agent/session-config/trial-gate"),
    import("@/lib/products"),
    import("@/lib/connectors/trial-end-number"),
  ]);
  // One catalogue read per request, shared by the prices and the limits.
  let rowP: Promise<CatalogueRow> | null = null;
  const row = () => (rowP ??= getCatalogueRow());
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
        // The sites rule: users.site has ONE reader (account-lookup). This page is vox-only
        // (requireVox) and the session is a vox account (session-jwt reads id AND site),
        // so the account's site is "vox" by construction, never re-read here.
        site: "vox",
      };
    },
    trialSecondsUsed: signupTrialSecondsUsedById,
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
    loadPendingOrder: async (userId, now) => {
      const [o] = await db
        .select({ createdAt: paymentOrders.createdAt })
        .from(paymentOrders)
        .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "pending"), gt(paymentOrders.expiresAt, now)))
        .orderBy(desc(paymentOrders.createdAt))
        .limit(1);
      return o ? { createdAt: o.createdAt.toISOString() } : null;
    },
    // The rows the delete lock reads, in ITS order (ORDER BY created_at, id: the database
    // decides, at microsecond precision); soft-deleted included, firstConnectorId skips them.
    loadConnectorRows: (userId) =>
      db
        .select({ id: connectors.id, deletedAt: connectors.deletedAt })
        .from(connectors)
        .where(eq(connectors.userId, userId))
        .orderBy(connectors.createdAt, connectors.id),
    // A failed read never shows a default amount: null, the page shows its placeholder (as ../pricing-source loadVoxPricing).
    loadPricing: async () => {
      try {
        return voxPricing(await row());
      } catch {
        return null;
      }
    },
    // Exactly the create route's read (lib/connectors/write.ts createConnector).
    loadConnectorLimits: async () => {
      try {
        return (await row()).connectorLimits ?? defaultConnectorLimits();
      } catch {
        return null;
      }
    },
    loadUsage: (userId) => loadUsageLikeBillingStats(userId).catch(() => null),
    loadNumberReleasedAtPause: numberReleasedAtPause,
    now: () => new Date(),
  };
}

/**
 * GET /api/dashboard/billing-stats usageByProduct for one account: the same
 * reads and the same inputs to accountUsageByProduct (the period window, the
 * annual sub-period, the paid orders' pinned terms, the entitlement, the
 * currency, the plan pool, the sign-up trial cap). A grandfathered account
 * (no products record) → null, as billing-stats omits the field.
 */
async function loadUsageLikeBillingStats(userId: string): Promise<UsageByProduct | null> {
  const [
    { db },
    { users, paymentOrders },
    { and, desc, eq },
    { currencyForLocale },
    { coveragesOf },
    { parseOrderLines },
    { usageWindowFor },
    { entitledProducts },
    { accountUsageByProduct },
    plans,
    { currentPeriodWindow },
  ] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("@/lib/hyp"),
    import("@/lib/order-create"),
    import("@/lib/order-lines"),
    import("@/lib/monthly-periods"),
    import("@/lib/product-entitlement"),
    import("@/lib/products-usage"),
    import("@/lib/plans"),
    import("@/lib/subscription"),
  ]);
  const [me] = await db
    .select({
      subscriptionStatus: users.subscriptionStatus,
      subscriptionPlan: users.subscriptionPlan,
      subscriptionPeriod: users.subscriptionPeriod,
      trialEndsAt: users.trialEndsAt,
      paidUntil: users.paidUntil,
      locale: users.locale,
      products: users.products,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!me) return null;
  const entitlement = entitledProducts({ subscriptionPlan: me.subscriptionPlan, subscriptionStatus: me.subscriptionStatus, products: me.products });
  if (entitlement.source !== "products") return null;
  const now = new Date();
  const planKey = plans.isValidPlanKey(me.subscriptionPlan) ? me.subscriptionPlan : plans.DEFAULT_PLAN_KEY;
  const plan = plans.PLANS.find((p) => p.key === planKey) ?? plans.PLANS[0];
  const period = me.subscriptionPeriod === "annual" || me.subscriptionPeriod === "monthly" ? me.subscriptionPeriod : null;
  const window = currentPeriodWindow(
    { subscriptionStatus: me.subscriptionStatus, subscriptionPlan: planKey, subscriptionPeriod: period, trialEndsAt: me.trialEndsAt ?? null, paidUntil: me.paidUntil ?? null },
    now,
  );
  const paid = await db
    .select({ products: paymentOrders.products })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "paid")))
    .orderBy(desc(paymentOrders.paidAt))
    .limit(50);
  const paidLines = paid.flatMap((p) => {
    const lines = p.products == null ? null : parseOrderLines(p.products);
    return lines ? [lines] : [];
  });
  return accountUsageByProduct({
    userId,
    window: usageWindowFor({ window, period, coverages: coveragesOf(paidLines), now }),
    paidOrders: paidLines.map((lines) => ({ lines })),
    entitlement,
    currency: currencyForLocale(me.locale ?? "fr"),
    planMinutes: plan.minutesIncluded,
    planOverage: plans.OVERAGE_RATE_ILS_PER_MIN,
    account: { subscriptionStatus: me.subscriptionStatus, role: me.role, trialEndsAt: me.trialEndsAt ?? null, site: "vox" },
  });
}

export type VoxBillingData = {
  account: VoxAccountData;
  plan: VoxPlanState;
  pricing: VoxPricing | null;
  ordersOn: boolean;
  /** B1: what the page may offer this account (lib/order-lines.ts voxOrderOffer, the order route's own rules). */
  orderOffer: VoxOrderOffer;
  /**
   * B1: an order of this account is waiting for its payment (created after the last paid one, not expired): the
   * customer may already have been charged, so the page offers no second payment. Read only while orders are open.
   */
  orderPending: boolean;
  /** Can an extra agent be bought (../pricing-source extraAgentOrderable, the public pages' « Bientôt » condition)? */
  extraOrderable: boolean;
  payments: VoxPayment[];
  /** The included agent: the server's first connector (firstConnectorId), null with no connector row. */
  firstConnectorId: string | null;
  /** The agents this account may have NOW: maxConnectors(account, catalogue limits); null when the row could not be read. */
  agentLimit: number | null;
  /** The agents a PAID account may have (maxConnectors outside the trial); null when the row could not be read. */
  agentLimitAfterTrial: number | null;
  /** The sign-up trial gate applies (connectorsInTrial: trialing / paused, non-admin, the site's rule). */
  trialGate: boolean;
  /** The period's usage (the connect entry of usageByProduct), null when the server has none. */
  usage: VoxUsage | null;
  /** The support address, null while VOX_SUPPORT_EMAIL is unset or invalid. */
  supportEmail: string | null;
  /** The support WhatsApp link, null while SUPPORT_WHATSAPP is unset or invalid. */
  supportUrl: string | null;
  /** Where the sign-up trial stops (lib/trial.ts), shown during the trial instead of the usage. */
  trialTerms: VoxTrialTerms;
  /**
   * VP 04/12: the account is paused (trial_paused) AND its agent number was
   * released at the pause: the page says « Le numéro de votre agent a été
   * libéré à la fin de l'essai… ». false otherwise, and on a read error.
   */
  numberReleasedAtPause: boolean;
  /**
   * ONE TRIAL PER VERIFIED E-MAIL: a returning e-mail's account (its trial
   * was already used): « Votre essai a déjà été utilisé. » instead of the
   * ended-trial screens. The account loader's flag (loadTrialState.reused);
   * false otherwise, and on a read error.
   */
  trialReused: boolean;
  /** VP 17/12: the trial is DEFERRED (an admin starts it); { cause } | null. The account loader's (loadTrialState.deferred). */
  trialDeferred: TrialDeferred;
  /**
   * The expired-subscription grace (lib/expired-grace.ts, the call gate's own
   * rule) for the owner banner: inGrace (expired, calls still served),
   * graceEndsAt (ISO: paid_until + EXPIRED_GRACE_DAYS), refused (calls
   * refused now). All false / null for any other status and for an admin.
   * Shown in account.timeZone.
   */
  expiredGrace: ExpiredGraceView;
  /** This account's incoming calls are refused now (account-source.ts callsPaused); false = taken, or not known. */
  callsPaused: boolean;
};

/** Session → account row, trial count, connectors, catalogue, usage, paid orders. A vanished account: back to sign-in. */
export async function loadVoxBilling(locale: VoxLocale, deps: VoxBillingDeps): Promise<VoxBillingData> {
  // The flag is read ONCE, below, gated on the row's own status (trial_paused):
  // the account reader does not ask it here, and gets this page's value.
  const shared = await loadVoxAccount(locale, { ...deps, loadNumberReleasedAtPause: undefined });
  const row = await deps.loadAccount(shared.userId);
  if (!row) redirect(SIGN_IN_PATH.vox(locale));
  // The trial count is read only while the trial gate could apply (as the gate does).
  const inTrial = row.subscriptionStatus === "trialing" || row.subscriptionStatus === "trial_paused";
  const paused = row.subscriptionStatus === "trial_paused";
  const [seconds, pricing, payments, rows, limits, usage, numberReleasedAtPause] = await Promise.all([
    inTrial ? deps.trialSecondsUsed(shared.userId) : 0,
    // A catalogue read that fails is "prices unavailable", never a broken page (the default loader already returns null).
    deps.loadPricing().catch(() => null),
    deps.loadPayments(shared.userId),
    deps.loadConnectorRows(shared.userId),
    deps.loadConnectorLimits(),
    deps.loadUsage(shared.userId),
    // Fail-open: a read error never breaks the page (false).
    paused && deps.loadNumberReleasedAtPause ? deps.loadNumberReleasedAtPause(shared.userId).catch(() => false) : false,
  ]);
  const account = { ...shared, numberReleasedAtPause };
  // The server's connector decision for THIS account (status, role AND site).
  const who = { subscriptionStatus: row.subscriptionStatus, role: row.role, site: row.site };
  const orderOffer = voxOrderOffer(
    voxOrdersOn(deps.env),
    { subscriptionStatus: row.subscriptionStatus, paidUntil: row.paidUntil ? new Date(row.paidUntil) : null },
    deps.env,
  );
  const pending = orderOffer === "open" && deps.loadPendingOrder ? await deps.loadPendingOrder(shared.userId, deps.now()) : null;
  const lastPaid = payments[0]?.paidAt ?? null;
  return {
    account,
    plan: voxPlanState(row, seconds, deps.now()),
    pricing,
    ordersOn: voxOrdersOn(deps.env),
    orderOffer,
    orderPending: pending !== null && (lastPaid === null || pending.createdAt > lastPaid),
    extraOrderable: deps.extraOrderable ?? extraAgentOrderable(deps.env),
    payments,
    firstConnectorId: firstConnectorId(rows),
    agentLimit: limits ? maxConnectors(who, limits) : null,
    // The paid plan's limit (the same rule, outside the trial): the « Après l'essai » rows.
    agentLimitAfterTrial: limits ? maxConnectors({ ...who, subscriptionStatus: "active" }, limits) : null,
    trialGate: connectorsInTrial(who),
    usage: voxUsage(usage),
    supportEmail: deps.supportEmail === undefined ? voxSupportEmail(deps.env) : deps.supportEmail,
    supportUrl: deps.supportUrl === undefined ? supportWhatsappUrl("vox", locale, deps.env) : deps.supportUrl,
    trialTerms: deps.trialTerms ?? voxTrialTerms(),
    numberReleasedAtPause,
    trialReused: account.trialReused,
    trialDeferred: account.trialDeferred,
    callsPaused: account.callsPaused !== null,
    expiredGrace: expiredGraceView(expiredGraceState(row, deps.now())),
  };
}
