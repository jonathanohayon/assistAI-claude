import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { canPurchasePlan, DEFAULT_PLAN_KEY, isValidPlanKey, type PlanKey } from "@/lib/plans";
import { offerOfPlan, siteAllows, WRONG_SITE } from "@/lib/site-offers";
import { classifyChange, effectiveDowngradeDate } from "@/lib/subscription";

// POST /api/dashboard/subscription/schedule-change
//
// Programme un DOWNGRADE en fin de période payée (pas de remboursement HYP →
// le tenant garde son plan supérieur jusqu'à paidUntil, puis bascule). Les
// upgrades ne passent PAS ici : ils sont immédiats via paiement HYP.
//
// Body: { plan: PlanKey | null, period?: 'monthly'|'annual' }
//   - plan null → annule un downgrade programmé.
//   - plan == plan courant → annule (no-op).
//   - plan upgrade → 400 (doit passer par le paiement).
//   - plan not publicly offered (and not the current one) → 400 plan_not_available.
export async function POST(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;

  // body optionnel : un body vide ⇒ plan undefined ⇒ annule le downgrade
  // programmé (même sémantique que { plan: null }).
  const body = (await req.json().catch(() => ({}))) as {
    plan?: string | null;
    period?: string;
  };

  const [me] = await db
    .select({
      subscriptionPlan: users.subscriptionPlan,
      subscriptionPeriod: users.subscriptionPeriod,
      paidUntil: users.paidUntil,
      site: users.site,
    })
    .from(users)
    .where(eq(users.id, guard.userId))
    .limit(1);
  if (!me) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Annulation d'un downgrade programmé.
  if (body.plan == null) {
    await db
      .update(users)
      .set({ scheduledPlan: null, scheduledPlanPeriod: null, scheduledPlanAt: null })
      .where(eq(users.id, guard.userId));
    await logEvent({
      source: "auth",
      event: "subscription_schedule_cleared",
      message: "subscription_schedule_cleared",
      userId: guard.userId,
      metadata: { cause: "customer" },
    });
    return NextResponse.json({ ok: true, cleared: true });
  }

  // Scheduling a plan is a plan grant: every plan is a reception plan, so a
  // vox / leads account is refused before anything is written
  // (lib/site-offers.ts). Clearing a schedule (above) stays allowed.
  if (!siteAllows(me.site, offerOfPlan(body.plan))) {
    return NextResponse.json(WRONG_SITE, { status: 409 });
  }
  if (!isValidPlanKey(body.plan)) {
    return NextResponse.json({ error: "invalid_plan" }, { status: 400 });
  }
  const nextPlan: PlanKey = body.plan;
  const currentPlan: PlanKey = isValidPlanKey(me.subscriptionPlan)
    ? me.subscriptionPlan
    : DEFAULT_PLAN_KEY;
  // Same rule as checkout (create-payment): only a publicly offered plan, or
  // the customer's own current plan (grandfathered legacy plans keep the
  // no-op path below). A non-public plan is never scheduled.
  if (!canPurchasePlan(nextPlan, currentPlan)) {
    return NextResponse.json({ error: "plan_not_available" }, { status: 400 });
  }

  const change = classifyChange(currentPlan, nextPlan);
  if (change === "same") {
    // Rien à programmer — on nettoie un éventuel downgrade pending.
    await db
      .update(users)
      .set({ scheduledPlan: null, scheduledPlanPeriod: null, scheduledPlanAt: null })
      .where(eq(users.id, guard.userId));
    // Audit (VP 17/12): every lifecycle transition writes its event.
    await logEvent({
      source: "auth",
      event: "subscription_schedule_cleared",
      message: "subscription_schedule_cleared",
      userId: guard.userId,
      metadata: { cause: "same_plan" },
    });
    return NextResponse.json({ ok: true, cleared: true });
  }
  if (change === "upgrade") {
    return NextResponse.json(
      { error: "upgrade_requires_payment" },
      { status: 400 },
    );
  }

  const period =
    body.period === "annual" || body.period === "monthly"
      ? body.period
      : me.subscriptionPeriod === "annual"
        ? "annual"
        : "monthly";

  const effectiveAt = effectiveDowngradeDate(
    {
      subscriptionStatus: "active",
      subscriptionPlan: currentPlan,
      subscriptionPeriod:
        me.subscriptionPeriod === "annual" ? "annual" : "monthly",
      trialEndsAt: null,
      paidUntil: me.paidUntil ?? null,
    },
    new Date(),
  );

  await db
    .update(users)
    .set({
      scheduledPlan: nextPlan,
      scheduledPlanPeriod: period,
      scheduledPlanAt: effectiveAt,
    })
    .where(eq(users.id, guard.userId));

  await logEvent({
    source: "auth",
    event: "subscription_downgrade_scheduled",
    message: "subscription_downgrade_scheduled",
    userId: guard.userId,
    metadata: { from: currentPlan, to: nextPlan, period, effectiveAt: effectiveAt.toISOString() },
  });

  return NextResponse.json({
    ok: true,
    scheduledPlan: nextPlan,
    effectiveAt: effectiveAt.toISOString(),
  });
}
