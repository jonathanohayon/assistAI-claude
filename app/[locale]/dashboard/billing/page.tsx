import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { renewsAutomatically } from "@/lib/billing/auto-renew";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { planCheckoutAllowed, planCheckoutMode } from "@/lib/plan-checkout-switch";
import { getLocalizedPlan } from "@/lib/plan-i18n";
import { getPlanPricingMap } from "@/lib/plan-pricing-storage";
import { paymentHold } from "@/lib/payment-return-state";
import { orderIsPaid } from "@/lib/recent-order";
import { DEFAULT_PLAN_KEY, canPurchasePlan, isValidPlanKey } from "@/lib/plans";

import { supportWhatsappUrl } from "@/lib/support-contact";
import { paidUntilDay } from "../settings/paid-until-day";
import { BillingClient } from "./client";
import { billingPlanCards } from "./plan-cards";

export const dynamic = "force-dynamic";

export default async function BillingPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ plan?: string; billing?: string; payment?: string | string[]; order?: string | string[] }>;
}) {
  const { locale } = await props.params;
  const session = await auth();
  if (!session?.user?.id) redirect(`/${locale}/login`);

  const { plan: hintedPlan, billing: hintedBilling, payment, order } = await props.searchParams;
  // ?payment=checking&order=<id>: once that order is paid (this account's only), the page says so instead.
  const heldOrderPaid = paymentHold(payment) === "checking" && typeof order === "string" && (await orderIsPaid(session.user.id, order));

  const [me] = await db
    .select({
      subscriptionPlan: users.subscriptionPlan,
      subscriptionStatus: users.subscriptionStatus,
      autoRenew: users.autoRenew,
      hypToken: users.hypToken,
      role: users.role,
      paidUntil: users.paidUntil,
      timeZone: users.timeZone,
    })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  const currentPlanKey = isValidPlanKey(me?.subscriptionPlan)
    ? me.subscriptionPlan
    : DEFAULT_PLAN_KEY;

  const currentPlan = getLocalizedPlan(locale, currentPlanKey);
  // Only a plan this customer can buy may be hinted (?plan=…), same rule as
  // the cards and the checkout.
  const hintedPlanKey =
    isValidPlanKey(hintedPlan) && canPurchasePlan(hintedPlan, currentPlanKey) ? hintedPlan : null;
  const pricing = await getPlanPricingMap();
  // One owner for "can this account be charged again by itself?" (lib/billing).
  // Only the boolean reaches the client, never the row.
  const autoRenew = renewsAutomatically(me);
  // PLAN_CHECKOUT (lib/plan-checkout-switch.ts) decided HERE: the client only
  // gets the boolean, never the env.
  const planCheckoutOpen = planCheckoutAllowed(planCheckoutMode(), me?.role === "admin");

  // The deletion's confirmation: the day only, never the row.
  const paidDay = paidUntilDay(me, locale, new Date());

  const t = await getTranslations({ locale, namespace: "DashboardBilling" });

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-10">
      <div className="flex flex-col gap-1">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--color-primary)]">
          {t("header")}
        </p>
        <h1 className="font-display text-3xl tracking-tight text-[var(--color-foreground)] sm:text-4xl">
          {t("title")}
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--color-muted-foreground)]">
          {t.rich("currentSubtitle", {
            planName: currentPlan.name,
            strong: (chunks) => (
              <span className="font-semibold text-[var(--color-foreground)]">
                {chunks}
              </span>
            ),
          })}
        </p>
      </div>

      <BillingClient
        plans={billingPlanCards(currentPlanKey)}
        pricing={pricing}
        currentPlanKey={currentPlanKey}
        hintedPlanKey={hintedPlanKey}
        initialBilling={hintedBilling === "annual" ? "annual" : "monthly"}
        email={session.user.email ?? ""}
        paidUntilDay={paidDay}
        autoRenew={autoRenew}
        planCheckoutOpen={planCheckoutOpen}
        supportUrl={supportWhatsappUrl("reception", locale)}
        heldOrderPaid={heldOrderPaid}
      />
    </div>
  );
}
