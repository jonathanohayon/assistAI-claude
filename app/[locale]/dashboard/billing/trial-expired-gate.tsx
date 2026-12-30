"use client";

import { motion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { DashboardGateKind } from "@/lib/dashboard-gate";
import { currencyForLocale } from "@/lib/hyp";
import { formatMoney } from "@/lib/money";
import { resolvePrice, withPrice, type PlanPricingMap, type PriceCurrency } from "@/lib/plan-pricing";
import { paymentHold, showsRecentOrder } from "@/lib/payment-return-state";
import { type Plan, type PlanKey } from "@/lib/plans";

import { PaymentHoldNotice, PaymentResultLine, PaymentStartErrorLine, RecentOrderNotice } from "./payment-notices";
import { createPaymentStart, NO_PAYMENT, type PaymentStart } from "./payment-start";

type Period = "monthly" | "annual";

/** A plan's price: the whole period's amount, so the word beside it is that period's. */
export function GatePrice({ price, currency, period }: { price: number; currency: PriceCurrency; period: Period }) {
  const locale = useLocale();
  const t = useTranslations("DashboardBilling");
  return (
    <p className="mt-1">
      <span className="font-display text-2xl font-bold tabular-nums text-[var(--color-foreground)]">
        {formatMoney(price, currency, locale)}
      </span>
      <span className="text-xs text-[var(--color-muted-foreground)]">
        {" "}
        {t(period === "annual" ? "gatePerYear" : "gatePerMonth")}
      </span>
    </p>
  );
}

/**
 * The plan grid, sized to its card count so no column is left empty (the
 * cards would otherwise sit to one side: left in LTR, right in RTL). One card
 * is centred with mx-auto, which is direction-neutral. Literal class strings
 * so Tailwind sees them.
 */
export function gatePlanGridClass(count: number): string {
  if (count <= 1) return "mx-auto mt-5 grid w-full max-w-xs gap-3";
  if (count === 2) return "mx-auto mt-5 grid w-full max-w-lg gap-3 sm:grid-cols-2";
  return "mt-5 grid gap-3 sm:grid-cols-3";
}

/** Which gate: a trial that ended (today's), or a PAID subscription past its grace (VP 18/12). ONE union: lib/dashboard-gate.ts. */
export type GateKind = DashboardGateKind;

type GateKey =
  | "gateSubtitle"
  | "gatePausedSubtitle"
  | "gatePausedSubtitleClosed"
  | "gateSubscriptionSubtitle"
  | "gateSubscriptionSubtitleClosed";

/**
 * The gate's subtitle. When the checkout is open: exactly the original
 * strings. While it is closed, the expired gate has NO subtitle (its heading
 * says why, and the closed notice below carries "write to us" + the support
 * link); the paused gate keeps only the retention fact.
 * The SUBSCRIPTION gate (a paid account past its grace) never says « essai » and promises nothing about
 * the number (no release rule exists yet): calls stopped, settings kept, and « choose a plan » only
 * while the checkout is open.
 */
export function gateSubtitle(
  paused: boolean,
  planCheckoutOpen: boolean,
  t: (key: GateKey) => string,
  kind: GateKind = "trial",
): string | null {
  if (kind === "subscription") return planCheckoutOpen ? t("gateSubscriptionSubtitle") : t("gateSubscriptionSubtitleClosed");
  if (planCheckoutOpen) return paused ? t("gatePausedSubtitle") : t("gateSubtitle");
  return paused ? t("gatePausedSubtitleClosed") : null;
}

/** The gate's heading key: the subscription gate has its own; a trial keeps today's two. */
export function gateHeadingKey(paused: boolean, kind: GateKind = "trial"): "gateHeading" | "gatePausedHeading" | "gateSubscriptionHeading" {
  if (kind === "subscription") return "gateSubscriptionHeading";
  return paused ? "gatePausedHeading" : "gateHeading";
}

/**
 * The DEFERRED gate's body (VP 17/12: the trial could not start, an admin starts it): the approved
 * sentence's contact clause only with a way to contact (the house rule: never « contactez-nous »
 * without one); without a support link, the sentence without that clause.
 */
export function gateDeferredBodyKey(supportUrl: string | null): "gateDeferredBody" | "gateDeferredBodyNoContact" {
  return supportUrl ? "gateDeferredBody" : "gateDeferredBodyNoContact";
}

/**
 * The deferred variant: heading + body + the support link when set. No plans, no pay button, no
 * checkout line, and NO status pill (VP 17/12: one clear state, « not started yet »; « En pause »
 * read as terminal / paused by us). It takes no cause: the layout hands the gate a boolean only.
 */
function DeferredGateBody({ supportUrl }: { supportUrl: string | null }) {
  const t = useTranslations("DashboardBilling");
  const tSupport = useTranslations("Support");
  return (
    <div className="text-center" data-gate="deferred">
      <h2 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">{t("gateDeferredHeading")}</h2>
      <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">{t(gateDeferredBodyKey(supportUrl))}</p>
      {supportUrl && (
        <a
          href={supportUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-5 py-2 text-sm font-medium text-white shadow-md transition-transform hover:scale-[1.02]"
        >
          {tSupport("waLabel")}
        </a>
      )}
    </div>
  );
}

/**
 * Gate bloquant affiché par le layout dashboard quand l'essai gratuit est
 * terminé et que le compte n'est pas payé (subscription "expired"). Force le
 * choix d'une formule puis la saisie CB via l'iframe de paiement HYP — c'est
 * le même flux que la page billing (POST /api/dashboard/hyp/create-payment).
 * While the plan checkout is closed (`planCheckoutOpen` false, decided on the
 * server), no pay button is rendered: the plans stay visible for reference,
 * with the "online payment opens soon" line and the support link instead.
 */
export function TrialExpiredGate({
  plans,
  paused = false,
  pricing: loadedPricing,
  planCheckoutOpen,
  logoutAction,
  supportUrl,
  gateKind = "trial",
  trialDeferred = false,
  recentOrder = false,
}: {
  plans: Plan[];
  /**
   * Which gate (lib/dashboard-gate.ts dashboardGateKind): "trial" (an ended /
   * paused trial) or "subscription" (an expired paid account past its grace,
   * with its own wording: gateHeadingKey / gateSubtitle).
   */
  gateKind?: DashboardGateKind;
  /**
   * VP 17/12: the account's trial is DEFERRED (it could not start; an admin starts it). A BOOLEAN
   * decided on the server: the cause never reaches the browser. Only for the "trial" gate.
   */
  trialDeferred?: boolean;
  /** Trial ended and the account is paused (number kept, never deleted). */
  paused?: boolean;
  pricing: PlanPricingMap;
  /** Server-decided: may this account start a plan checkout right now? */
  planCheckoutOpen: boolean;
  logoutAction: () => Promise<void>;
  /** The support WhatsApp link, built on the server (lib/support-contact.ts); null → no link, no "write to us". */
  supportUrl: string | null;
  /** An order opened a short while ago has no result (lib/recent-order.ts, read by the layout). */
  recentOrder?: boolean;
}) {
  const t = useTranslations("DashboardBilling");
  const tPlans = useTranslations("Plans");
  const tSupport = useTranslations("Support");
  const locale = useLocale();
  const currency = currencyForLocale(locale);

  const [period, setPeriod] = useState<Period>("monthly");
  // The same code as the billing page's window (./payment-start.ts): one request at a time.
  const [chosen, setChosen] = useState<PlanKey | null>(null);
  const [{ url: payUrl, loading, error }, setPayStart] = useState<PaymentStart>(NO_PAYMENT);
  // The prices as loaded, then with any newer amount the route answers.
  const [pricing, setPricing] = useState(loadedPricing);
  const [payFlow] = useState(() => createPaymentStart({ fetchImpl: (...a) => fetch(...a), onChange: setPayStart, onAmount: (o, amount) => setPricing((p) => withPrice(p, o.plan, o.period, o.expected.currency, amount)) }));
  const loadingPlan = loading ? chosen : null;

  // The focus goes on to the form that takes the buttons' place, and back to the chosen plan's button after it.
  const formRef = useRef<HTMLIFrameElement | null>(null);
  const chosenRef = useRef<HTMLButtonElement | null>(null);
  const hadForm = useRef(false);
  useEffect(() => {
    if (payUrl) formRef.current?.focus();
    else if (hadForm.current) chosenRef.current?.focus();
    hadForm.current = payUrl !== null;
  }, [payUrl]);

  const planName = (p: Plan) => {
    try {
      return tPlans(`${p.key}.name`);
    } catch {
      return p.name;
    }
  };

  // Another period: back to the buttons.
  const changePeriod = (next: Period) => {
    if (next === period) return;
    setPeriod(next);
    payFlow.reset();
  };

  const startPayment = (plan: PlanKey) => {
    if (!planCheckoutOpen || loadingPlan) return;
    if (payFlow.pay({ plan, period, locale, expected: { amount: resolvePrice(pricing, plan, period, currency), currency } }).taken) setChosen(plan);
  };

  // The gate covers the billing page the payment returns to: it says the same thing there, and offers no payment
  // while one is being checked.
  const search = useSearchParams();
  const address = { payment: search?.get("payment"), paid: search?.get("paid") };
  const hold = paymentHold(address.payment);

  const subtitle = gateSubtitle(paused, planCheckoutOpen, t, gateKind);

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-[#1e2937]/70 p-4 backdrop-blur-md sm:items-center">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="my-auto w-full max-w-2xl rounded-3xl border border-[var(--color-border)] bg-white p-6 shadow-2xl sm:p-8"
      >
        {trialDeferred && gateKind === "trial" ? (
          <>
            <DeferredGateBody supportUrl={supportUrl} />
            <form action={logoutAction} className="mt-5 text-center">
              <button
                type="submit"
                className="text-xs text-[var(--color-muted-foreground)] underline-offset-2 hover:underline"
              >
                {t("gateLogout")}
              </button>
            </form>
          </>
        ) : hold ? (
          <div data-gate="payment-hold" className="text-center">
            <h2 className="font-display text-2xl tracking-tight text-[var(--color-foreground)]">{t(gateHeadingKey(paused, gateKind))}</h2>
            <div className="mt-5">
              <PaymentHoldNotice hold={hold} supportUrl={supportUrl} />
            </div>
            <form action={logoutAction} className="mt-5">
              <button
                type="submit"
                className="text-xs text-[var(--color-muted-foreground)] underline-offset-2 hover:underline"
              >
                {t("gateLogout")}
              </button>
            </form>
          </div>
        ) : payUrl ? (
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => payFlow.reset()}
              className="text-xs font-medium text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            >
              ← {t("gateBack")}
            </button>
            <iframe
              ref={formRef}
              key={payUrl}
              src={payUrl}
              title="Paiement HYP"
              allow="payment"
              className="h-[560px] w-full rounded-2xl border border-[var(--color-border)]"
            />
          </div>
        ) : (
          <>
            <div className="text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 ring-1 ring-amber-200">
                {paused && gateKind === "trial" ? t("statusPaused") : t("statusExpired")}
              </span>
              <h2 className="mt-3 font-display text-2xl tracking-tight text-[var(--color-foreground)]">
                {t(gateHeadingKey(paused, gateKind))}
              </h2>
              {subtitle && (
                <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">{subtitle}</p>
              )}
            </div>

            {(address.payment === "failed" || address.payment === "cancelled") && (
              <div className="mt-5 text-center">
                <PaymentResultLine kind={address.payment === "failed" ? "err" : "info"}>
                  {t(address.payment === "failed" ? "paymentFailed" : "paymentCancelled")}
                </PaymentResultLine>
              </div>
            )}
            {showsRecentOrder(recentOrder, address) && (
              <div className="mt-5 text-center">
                <RecentOrderNotice />
              </div>
            )}

            {/* Toggle mensuel / annuel */}
            <div className="mt-5 flex justify-center">
              <div className="inline-flex rounded-full border border-[var(--color-border)] bg-[var(--color-muted)] p-1">
                {(["monthly", "annual"] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => changePeriod(opt)}
                    className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                      period === opt
                        ? "bg-white text-[var(--color-foreground)] shadow-sm"
                        : "text-[var(--color-muted-foreground)]"
                    }`}
                  >
                    {opt === "monthly" ? t("monthly") : t("annual")}
                  </button>
                ))}
              </div>
            </div>

            <div className={gatePlanGridClass(plans.length)}>
              {plans.map((p) => {
                const price = resolvePrice(pricing, p.key, period, currency);
                return (
                  <div
                    key={p.key}
                    className="flex flex-col rounded-2xl border border-[var(--color-border)] bg-white p-4 transition-shadow hover:shadow-md"
                  >
                    <p className="font-display text-lg text-[var(--color-foreground)]">
                      {planName(p)}
                    </p>
                    <GatePrice price={price} currency={currency} period={period} />
                    {planCheckoutOpen && (
                      // aria-disabled, not disabled: the focus stays on it while it loads.
                      <button
                        type="button"
                        ref={p.key === chosen ? chosenRef : undefined}
                        onClick={() => startPayment(p.key)}
                        aria-disabled={loading || undefined}
                        aria-busy={loadingPlan === p.key || undefined}
                        className="mt-4 inline-flex items-center justify-center rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-4 py-2 text-sm font-medium text-white shadow-md transition-transform hover:scale-[1.02] aria-disabled:opacity-60"
                      >
                        {loadingPlan === p.key ? t("processing") : t("gateSelect")}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {!planCheckoutOpen && (
              <div
                data-testid="checkout-closed"
                className="mt-5 flex flex-col items-center gap-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-muted)] p-4 text-center"
              >
                <p className="text-sm text-[var(--color-foreground)]">
                  {supportUrl ? t("checkoutClosed") : t("checkoutClosedNoContact")}
                </p>
                {supportUrl && (
                  <a
                    href={supportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-5 py-2 text-sm font-medium text-white shadow-md transition-transform hover:scale-[1.02]"
                  >
                    {tSupport("waLabel")}
                  </a>
                )}
              </div>
            )}

            {error && <PaymentStartErrorLine error={error} supportUrl={supportUrl} className="mt-3 text-center text-xs" />}

            <form action={logoutAction} className="mt-5 text-center">
              <button
                type="submit"
                className="text-xs text-[var(--color-muted-foreground)] underline-offset-2 hover:underline"
              >
                {t("gateLogout")}
              </button>
            </form>
          </>
        )}
      </motion.div>
    </div>
  );
}
