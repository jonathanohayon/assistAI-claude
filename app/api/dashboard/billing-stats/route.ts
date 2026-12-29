import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { db } from "@/lib/db";
import { realCallCountSql, realCallOnly } from "@/lib/calls/is-test";
import { calls, campaignCalls, paymentOrders, users } from "@/lib/db/schema";
import { currencyForLocale } from "@/lib/hyp";
import { coveragesOf } from "@/lib/order-create";
import { invoiceLines, parseOrderLines, type OrderLine } from "@/lib/order-lines";
import { usageWindowFor } from "@/lib/monthly-periods";
import { entitledProducts } from "@/lib/product-entitlement";
import { accountUsageByProduct } from "@/lib/products-usage";
import { hasRecentOrder } from "@/lib/recent-order";
import {
  DEFAULT_PLAN_KEY,
  OVERAGE_RATE_ILS_PER_MIN,
  PLANS,
  isValidPlanKey,
  type PlanKey,
} from "@/lib/plans";
import {
  currentPeriodWindow,
  type SubUser,
} from "@/lib/subscription";

// GET /api/dashboard/billing-stats?asUserId=<uuid>
//
// Renvoie tout ce dont le dashboard billing a besoin : état de l'abonnement,
// fenêtre de période courante, usage (minutes consommées vs incluses), volume
// d'appels par jour (entrants/sortants), répartition par issue, et l'historique
// de paiements (reçus). `asUserId` permet à un admin d'auditer un tenant.
//
// Aucune écriture. Toute l'agrégation est faite en SQL (timezone Asia/Jerusalem
// pour le group-by par jour, cohérent avec le reste de l'app).

const TZ = "Asia/Jerusalem";

export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if ("unverified" in r) {
    return unverifiedRefusal();
  }
  if ("forbidden" in r) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const userId = r.userId;

  const [me] = await db
    .select({
      subscriptionStatus: users.subscriptionStatus,
      subscriptionPlan: users.subscriptionPlan,
      subscriptionPeriod: users.subscriptionPeriod,
      trialEndsAt: users.trialEndsAt,
      // SITE10: the sign-up trial's cap is shown only where the account trial applies.
      site: users.site,
      paidUntil: users.paidUntil,
      autoRenew: users.autoRenew,
      cancelledAt: users.cancelledAt,
      scheduledPlan: users.scheduledPlan,
      scheduledPlanPeriod: users.scheduledPlanPeriod,
      scheduledPlanAt: users.scheduledPlanAt,
      cardLast4: users.cardLast4,
      cardBrand: users.cardBrand,
      locale: users.locale,
      products: users.products,
      role: users.role,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!me) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const now = new Date();
  const planKey: PlanKey = isValidPlanKey(me.subscriptionPlan)
    ? me.subscriptionPlan
    : DEFAULT_PLAN_KEY;
  const plan = PLANS.find((p) => p.key === planKey) ?? PLANS[0];
  const minutesIncluded = plan.minutesIncluded;

  const subUser: SubUser = {
    subscriptionStatus: me.subscriptionStatus,
    subscriptionPlan: planKey,
    subscriptionPeriod:
      me.subscriptionPeriod === "annual" || me.subscriptionPeriod === "monthly"
        ? me.subscriptionPeriod
        : null,
    trialEndsAt: me.trialEndsAt ?? null,
    paidUntil: me.paidUntil ?? null,
  };
  const window = currentPeriodWindow(subUser, now);

  // ─ Usage : minutes consommées sur la période (entrants + sortants) ─
  const [inboundAgg] = await db
    .select({
      // Minutes: every row, test sessions included; the count: real calls
      // only (lib/calls/is-test.ts).
      seconds: sql<number>`coalesce(sum(${calls.durationSeconds}), 0)::int`,
      count: realCallCountSql(),
    })
    .from(calls)
    .where(
      and(
        eq(calls.userId, userId),
        gte(calls.createdAt, window.start),
        lte(calls.createdAt, window.end),
      ),
    );

  const [outboundAgg] = await db
    .select({
      seconds: sql<number>`coalesce(sum(${campaignCalls.durationSeconds}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(campaignCalls)
    .where(
      and(
        eq(campaignCalls.userId, userId),
        gte(campaignCalls.createdAt, window.start),
        lte(campaignCalls.createdAt, window.end),
      ),
    );

  const minutesUsed = Math.round(
    ((inboundAgg?.seconds ?? 0) + (outboundAgg?.seconds ?? 0)) / 60,
  );

  // ─ Appels par jour (TZ Jerusalem) : entrants + sortants, fusionnés ─
  const inboundDaily = await db
    .select({
      date: sql<string>`to_char(${calls.createdAt} at time zone ${TZ}, 'YYYY-MM-DD')`,
      count: sql<number>`count(*)::int`,
    })
    .from(calls)
    .where(
      and(
        eq(calls.userId, userId),
        gte(calls.createdAt, window.start),
        lte(calls.createdAt, window.end),
        realCallOnly(),
      ),
    )
    .groupBy(sql`1`);

  const outboundDaily = await db
    .select({
      date: sql<string>`to_char(${campaignCalls.createdAt} at time zone ${TZ}, 'YYYY-MM-DD')`,
      count: sql<number>`count(*)::int`,
    })
    .from(campaignCalls)
    .where(
      and(
        eq(campaignCalls.userId, userId),
        gte(campaignCalls.createdAt, window.start),
        lte(campaignCalls.createdAt, window.end),
      ),
    )
    .groupBy(sql`1`);

  const byDate = new Map<string, { inbound: number; outbound: number }>();
  for (const r of inboundDaily) {
    const e = byDate.get(r.date) ?? { inbound: 0, outbound: 0 };
    e.inbound = r.count;
    byDate.set(r.date, e);
  }
  for (const r of outboundDaily) {
    const e = byDate.get(r.date) ?? { inbound: 0, outbound: 0 };
    e.outbound = r.count;
    byDate.set(r.date, e);
  }
  const callsPerDay = [...byDate.entries()]
    .map(([date, v]) => ({ date, inbound: v.inbound, outbound: v.outbound }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // ─ Répartition par issue (campagnes sortantes) ─
  const outcomeRows = await db
    .select({
      outcome: campaignCalls.outcome,
      count: sql<number>`count(*)::int`,
    })
    .from(campaignCalls)
    .where(
      and(
        eq(campaignCalls.userId, userId),
        gte(campaignCalls.createdAt, window.start),
        lte(campaignCalls.createdAt, window.end),
      ),
    )
    .groupBy(campaignCalls.outcome);

  // ─ Historique de paiements (reçus) ─
  const payments = await db
    .select({
      id: paymentOrders.id,
      planKey: paymentOrders.planKey,
      period: paymentOrders.period,
      currency: paymentOrders.currency,
      amount: paymentOrders.expectedAmount,
      status: paymentOrders.status,
      kind: paymentOrders.kind,
      paidAt: paymentOrders.paidAt,
      createdAt: paymentOrders.createdAt,
      products: paymentOrders.products,
    })
    .from(paymentOrders)
    .where(
      and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "paid")),
    )
    .orderBy(desc(paymentOrders.paidAt))
    .limit(50);

  const currency = currencyForLocale(me.locale ?? "fr");

  // P2: per-product usage, ONLY for an account with a valid users.products
  // record. A grandfathered account gets no extra read and no extra field:
  // its response is byte-identical to before (scripts/products-usage-db.sh).
  // The paid multi-line orders among the rows above: the annual anchor and
  // the pinned terms of the period shown (lib/order-terms.ts).
  const paidLines = payments.flatMap((p) => {
    const lines = p.products == null ? null : parseOrderLines(p.products);
    return lines ? [lines] : ([] as OrderLine[][]);
  });
  const entitlement = entitledProducts({
    subscriptionPlan: me.subscriptionPlan,
    subscriptionStatus: me.subscriptionStatus,
    products: me.products,
  });
  const usageByProduct =
    entitlement.source === "products"
      ? await accountUsageByProduct({
          userId,
          // An annual account's catalogue minutes are per MONTH: its usage
          // is this monthly sub-period's, with the same boundaries overage
          // billing uses (anchored on the paid annual coverage, read from
          // the paid orders already loaded above). Monthly / trial: unchanged.
          window: usageWindowFor({
            window,
            period: subUser.subscriptionPeriod,
            coverages: coveragesOf(paidLines),
            now,
          }),
          // The period's own terms: a catalogue edit after the payment
          // applies at the NEXT payment, never to the period it paid.
          paidOrders: paidLines.map((lines) => ({ lines })),
          entitlement,
          currency,
          planMinutes: minutesIncluded,
          planOverage: OVERAGE_RATE_ILS_PER_MIN,
          account: { subscriptionStatus: me.subscriptionStatus, role: me.role, trialEndsAt: me.trialEndsAt ?? null, site: me.site },
        })
      : null;

  const recentOrder = await hasRecentOrder(userId, now);

  return NextResponse.json({
    plan: planKey,
    status: me.subscriptionStatus,
    period: subUser.subscriptionPeriod,
    paidUntil: me.paidUntil?.toISOString() ?? null,
    trialEndsAt: me.trialEndsAt?.toISOString() ?? null,
    autoRenew: me.autoRenew,
    cancelledAt: me.cancelledAt?.toISOString() ?? null,
    scheduledPlan: isValidPlanKey(me.scheduledPlan) ? me.scheduledPlan : null,
    scheduledPlanPeriod: me.scheduledPlanPeriod ?? null,
    scheduledPlanAt: me.scheduledPlanAt?.toISOString() ?? null,
    card: me.cardLast4 ? { last4: me.cardLast4, brand: me.cardBrand } : null,
    currency,
    window: {
      start: window.start.toISOString(),
      end: window.end.toISOString(),
      kind: window.kind,
    },
    usage: {
      minutesUsed,
      minutesIncluded,
      overageRateIls: OVERAGE_RATE_ILS_PER_MIN,
    },
    ...(usageByProduct ? { usageByProduct } : {}),
    // An order opened within the hour with no result: the page asks, never blocks.
    ...(recentOrder ? { recentOrder } : {}),
    callsPerDay,
    outcomes: {
      inboundTotal: inboundAgg?.count ?? 0,
      outboundTotal: outboundAgg?.count ?? 0,
      campaign: outcomeRows.map((r) => ({ outcome: r.outcome, count: r.count })),
    },
    payments: payments.map((p) => ({
      id: p.id,
      planKey: p.planKey,
      period: p.period,
      currency: p.currency,
      amount: p.amount,
      status: p.status,
      kind: p.kind,
      paidAt: p.paidAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
      // P4, additive: a multi-line order lists its lines; a legacy order
      // (products NULL) has no `lines` key, so its row is byte-identical.
      ...invoiceLines(p.products),
    })),
  });
}
