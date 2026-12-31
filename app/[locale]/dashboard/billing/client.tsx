"use client";

import { motion } from "motion/react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  type Billing,
  PlanCard,
  useExchangeRates,
} from "@/components/plans/PlanCard";
import { currencyForLocale } from "@/lib/hyp";
import {
  resolvePrice,
  withPrice,
  type PlanPricingMap,
} from "@/lib/plan-pricing";
import { type Plan, type PlanKey } from "@/lib/plans";
import { useModalDialog } from "@/lib/use-modal-dialog";
import { classifyChange } from "@/lib/subscription";

import { paymentHold, showsRecentOrder } from "@/lib/payment-return-state";

import { PaymentHoldNotice, PaymentResultLine, PaymentStartErrorLine, RecentOrderNotice } from "./payment-notices";
import { createPaymentStart, NO_PAYMENT, type PaymentStart } from "./payment-start";
import { closedCheckoutView, renewTarget, renewalView, type RenewalView } from "./renewal-view";

import { DeleteAccountSection } from "../settings/delete-account-section";
import { STATUS_LABEL_KEY } from "./status-label";
import CallsPerDayChart from "./charts/CallsPerDayChart";
import { MinutesGauge } from "./charts/MinutesGauge";
import OutcomeDonut from "./charts/OutcomeDonut";
import SpendChart from "./charts/SpendChart";
import { spendByCurrency } from "./charts/spend-data";
import { currencySign, formatMoney } from "@/lib/money";

// The status → catalogue key map is shared with the settings page (./status-label.ts).

// ─── Types (mirror /api/dashboard/billing-stats) ────────────────────────────

interface BillingStats {
  plan: PlanKey;
  status: "trialing" | "trial_paused" | "active" | "cancelled" | "expired";
  period: "monthly" | "annual" | null;
  paidUntil: string | null;
  trialEndsAt: string | null;
  autoRenew: boolean;
  cancelledAt: string | null;
  scheduledPlan: PlanKey | null;
  scheduledPlanPeriod: "monthly" | "annual" | null;
  scheduledPlanAt: string | null;
  card: { last4: string; brand: string | null } | null;
  currency: "ILS" | "EUR";
  window: { start: string; end: string; kind: "trial" | "paid" | "expired" };
  usage: { minutesUsed: number; minutesIncluded: number; overageRateIls: number };
  /** Set (true) only while an order opened a short while ago has no result (lib/recent-order.ts). */
  recentOrder?: boolean;
  callsPerDay: { date: string; inbound: number; outbound: number }[];
  outcomes: {
    inboundTotal: number;
    outboundTotal: number;
    campaign: { outcome: string; count: number }[];
  };
  payments: {
    id: string;
    planKey: string;
    period: string;
    currency: string;
    amount: number;
    status: string;
    kind: string;
    paidAt: string | null;
    createdAt: string;
  }[];
}

// ─── BillingToggle ───────────────────────────────────────────────────────────

function BillingToggle({
  value,
  onChange,
}: {
  value: Billing;
  onChange: (v: Billing) => void;
}) {
  const t = useTranslations("DashboardBilling");
  return (
    <div
      role="tablist"
      aria-label={t("billingToggleAria")}
      className="relative inline-flex items-center gap-1 rounded-full border border-[var(--color-border)] bg-white p-1 shadow-xs"
    >
      {(["monthly", "annual"] as const).map((opt) => {
        const active = value === opt;
        return (
          <button
            key={opt}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt)}
            className={`relative z-10 inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
              active
                ? "text-white"
                : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
            }`}
          >
            {active && (
              <motion.span
                layoutId="billing-pill-dashboard"
                transition={{ type: "spring", stiffness: 380, damping: 32 }}
                className="absolute inset-0 -z-10 rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#f472b6] shadow-sm"
              />
            )}
            {/* No discount badge: the annual saving is said once, below the
                toggle (annualSavings, "2 mois offerts"). */}
            {opt === "monthly" ? t("monthly") : t("annual")}
          </button>
        );
      })}
    </div>
  );
}

// ─── BillingClient ───────────────────────────────────────────────────────────

export function BillingClient({
  plans,
  pricing: loadedPricing,
  currentPlanKey,
  hintedPlanKey,
  initialBilling,
  email,
  paidUntilDay,
  autoRenew,
  planCheckoutOpen,
  supportUrl,
  heldOrderPaid = false,
}: {
  plans: Plan[];
  pricing: PlanPricingMap;
  currentPlanKey: PlanKey;
  hintedPlanKey: PlanKey | null;
  initialBilling: Billing;
  email: string;
  /** For the deletion's confirmation (settings/paid-until-day.ts). */
  paidUntilDay: string | null;
  /** Server-decided: can this account really be charged again by itself? */
  autoRenew: boolean;
  /** Server-decided: may this account start a plan checkout right now?
   *  False: no pay / renew / upgrade button is rendered, the "online payment
   *  opens soon" line and the support link are shown instead. */
  planCheckoutOpen: boolean;
  /** The support WhatsApp link, built on the server (lib/support-contact.ts); null → no link, no "write to us". */
  supportUrl: string | null;
  /** The order named by ?payment=checking is paid by now (server read, this account only). */
  heldOrderPaid?: boolean;
}) {
  const t = useTranslations("DashboardBilling");
  const tSupport = useTranslations("Support");
  const tPlans = useTranslations("Plans");
  // lib/plans.ts names are French; the localized name lives in messages.
  const planName = (key: string) =>
    tPlans.has(`${key}.name`)
      ? tPlans(`${key}.name`)
      : (plans.find((p) => p.key === key)?.name ?? key);
  const locale = useLocale();
  const currency = currencyForLocale(locale);
  const rates = useExchangeRates();
  const [billing, setBilling] = useState<Billing>(initialBilling);
  const search = useSearchParams();

  const [stats, setStats] = useState<BillingStats | null>(null);
  const [busy, setBusy] = useState(false);

  // Payment modal (HYP iframe) — initial subscription + upgrades.
  const [payPlan, setPayPlan] = useState<PlanKey | null>(null);
  const [payPeriod, setPayPeriod] = useState<Billing>(billing);
  // The window opens on the price; the order is created by its « Pay » button only.
  const [payStart, setPayStart] = useState<PaymentStart>(NO_PAYMENT);
  // The prices as loaded, then with any newer amount the route answers.
  const [pricing, setPricing] = useState(loadedPricing);
  const [payFlow] = useState(() => createPaymentStart({ fetchImpl: (...a) => fetch(...a), onChange: setPayStart, onAmount: (o, amount) => setPricing((p) => withPrice(p, o.plan, o.period, o.expected.currency, amount)) }));

  const loadStats = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard/billing-stats");
      if (res.ok) setStats((await res.json()) as BillingStats);
    } catch {
      /* silencieux — la grille de plans reste utilisable sans les stats */
    }
  }, []);
  useEffect(() => {
    // Fetch async au montage : setStats s'exécute après l'await (pas un
    // setState synchrone), c'est le cas légitime "sync depuis un système
    // externe". On désactive la règle qui ne distingue pas l'async.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadStats();
  }, [loadStats]);

  const fmtDate = useCallback(
    (iso: string | null) => {
      if (!iso) return "—";
      try {
        return new Intl.DateTimeFormat(locale, {
          day: "2-digit",
          month: "long",
          year: "numeric",
        }).format(new Date(iso));
      } catch {
        return iso.slice(0, 10);
      }
    },
    [locale],
  );

  const paid = search.get("paid");
  const payment = search.get("payment");
  // We are checking a payment: no pay button for this visit, unless the server says that order is paid by now.
  const hold = heldOrderPaid ? null : paymentHold(payment);
  const recentOrder = showsRecentOrder(stats?.recentOrder === true, { payment, paid }) && !heldOrderPaid;
  const flash = (() => {
    if (paid === "1" || heldOrderPaid) return { kind: "ok" as const, msg: t("paymentSuccess") };
    if (payment === "failed")
      return { kind: "err" as const, msg: t("paymentFailed") };
    if (payment === "cancelled")
      return { kind: "info" as const, msg: t("paymentCancelled") };
    return null;
  })();

  function openPayment(planKey: PlanKey, period: Billing = billing) {
    if (!planCheckoutOpen) return;
    if (hold) return;
    payFlow.reset();
    setPayPeriod(period);
    setPayPlan(planKey);
  }
  function closePayment() {
    setPayPlan(null);
    payFlow.reset();
  }
  function changePayPeriod(period: Billing) {
    if (period === payPeriod) return;
    payFlow.reset();
    setPayPeriod(period);
  }

  // ─ Subscription actions ─
  const post = useCallback(
    async (url: string, body?: unknown) => {
      setBusy(true);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        });
        await res.json().catch(() => ({}));
        await loadStats();
      } finally {
        setBusy(false);
      }
    },
    [loadStats],
  );

  const cancelSub = () => {
    if (typeof window !== "undefined" && !window.confirm(t("cancelConfirm")))
      return;
    void post("/api/dashboard/subscription/cancel");
  };
  const resumeSub = () => void post("/api/dashboard/subscription/resume");
  const scheduleDowngrade = (planKey: PlanKey) => {
    const date = fmtDate(stats?.paidUntil ?? null);
    const name = planName(planKey);
    if (
      typeof window !== "undefined" &&
      !window.confirm(t("scheduleConfirm", { plan: name, date }))
    )
      return;
    void post("/api/dashboard/subscription/schedule-change", {
      plan: planKey,
      period: billing,
    });
  };
  const clearSchedule = () =>
    void post("/api/dashboard/subscription/schedule-change", { plan: null });

  const payPlanObj = plans.find((p) => p.key === payPlan) ?? null;
  const threeUp = plans.length > 2;
  const statusLabel = stats ? t(STATUS_LABEL_KEY[stats.status] ?? "statusExpired") : "";
  const renewal = stats ? renewalView(stats, autoRenew) : null;
  const view = renewal && hold ? { ...renewal, renewButton: false } : renewal;
  const renew = () => {
    if (!stats) return;
    const target = renewTarget(currentPlanKey, stats, billing);
    openPayment(target.plan, target.period);
  };

  return (
    <div className="mt-8 flex flex-col gap-10">
      {flash && (
        <PaymentResultLine kind={flash.kind}>{flash.msg}</PaymentResultLine>
      )}
      {hold && <PaymentHoldNotice hold={hold} supportUrl={supportUrl} />}
      {recentOrder && <RecentOrderNotice />}

      {/* ── Current plan header ─────────────────────────────────────────── */}
      {stats && view && (
        <CurrentPlanCard
          stats={stats}
          view={planCheckoutOpen ? view : closedCheckoutView(view, supportUrl !== null)}
          statusLabel={statusLabel}
          planName={planName(stats.plan)}
          scheduledPlanName={
            // planName, not `plans`: a downgrade scheduled before the grid
            // changed may name a plan that is no longer a card.
            stats.scheduledPlan ? planName(stats.scheduledPlan) : null
          }
          fmtDate={fmtDate}
          busy={busy}
          onResume={resumeSub}
          onRenew={renew}
          renewPending={payStart.loading && payPlan === currentPlanKey}
          onClearSchedule={clearSchedule}
          t={t}
        />
      )}

      {/* ── Usage ───────────────────────────────────────────────────────── */}
      {stats && (
        <section className="flex flex-col gap-4">
          <SectionTitle title={t("sectionUsage")} />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <MinutesGauge
              used={stats.usage.minutesUsed}
              included={stats.usage.minutesIncluded}
              title={t("usageTitle")}
              usedLabel={t("minutesUsedLabel")}
              includedLabel={t("minutesIncludedLabel")}
              overageLabel={t("overageWarning", {
                rate: formatMoney(stats.usage.overageRateIls, "ILS", locale, true),
              })}
            />
            <div className="lg:col-span-2">
              <CallsPerDayChart
                data={stats.callsPerDay}
                title={t("callsPerDayTitle")}
                inboundLabel={t("inboundLabel")}
                outboundLabel={t("outboundLabel")}
                emptyLabel={t("chartEmpty")}
              />
            </div>
          </div>
          <OutcomeDonut
            title={t("donutTitle")}
            emptyLabel={t("chartEmpty")}
            data={[
              {
                label: t("inboundLabel"),
                value: stats.outcomes.inboundTotal,
                color: "var(--color-primary)",
              },
              {
                label: t("outboundLabel"),
                value: stats.outcomes.outboundTotal,
                color: "var(--color-accent)",
              },
            ]}
          />
        </section>
      )}

      {/* ── Spend & invoices ────────────────────────────────────────────── */}
      {stats && (
        <section className="flex flex-col gap-4">
          <SectionTitle title={t("sectionSpend")} />
          {spendByCurrency(stats.payments, currency).map((g, _, all) => (
            <SpendChart
              key={g.currency}
              data={g.data}
              currency={g.currency}
              title={all.length > 1 ? `${t("spendTitle")} · ${currencySign(g.currency)}` : t("spendTitle")}
              emptyLabel={t("chartEmpty")}
            />
          ))}
          <InvoicesTable
            payments={stats.payments}
            planName={planName}
            fmtDate={fmtDate}
            t={t}
          />
        </section>
      )}

      {/* ── Payment method ──────────────────────────────────────────────── */}
      {stats && (
        <section className="flex flex-col gap-4">
          <SectionTitle title={t("sectionPaymentMethod")} />
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] bg-white p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-12 items-center justify-center rounded-md bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] text-[10px] font-bold text-white">
                CARD
              </span>
              <p className="text-sm text-[var(--color-foreground)]">
                {stats.card
                  ? t("cardOnFile", { last4: stats.card.last4 })
                  : t("noCardOnFile")}
              </p>
            </div>
            <p className="text-[11px] text-[var(--color-muted-foreground)]">
              {t("cardManagedNote")}
            </p>
          </div>
        </section>
      )}

      {/* ── Plans grid ──────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-4">
        <SectionTitle title={t("sectionPlans")} />
        <div className="flex flex-col items-center gap-2">
          <BillingToggle value={billing} onChange={setBilling} />
          <p className="text-[11px] text-[var(--color-muted-foreground)]">
            {t("annualSavings")}
          </p>
        </div>

        {!planCheckoutOpen && (
          <CheckoutClosedNotice
            text={t("checkoutClosed")}
            textNoContact={t("checkoutClosedNoContact")}
            linkLabel={tSupport("waLabel")}
            href={supportUrl}
          />
        )}

        {/* 2 cards (the public grid) like the landing; 3 only for a legacy
            subscriber, whose own plan is shown next to the public ones. */}
        <div
          className={
            threeUp
              ? "mx-auto mt-4 grid max-w-5xl grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-5"
              : "mx-auto mt-4 grid w-full max-w-3xl grid-cols-1 gap-6 sm:grid-cols-2 lg:gap-5"
          }
        >
          {plans.map((plan) => {
            const isCurrent = plan.key === currentPlanKey;
            const change = classifyChange(currentPlanKey, plan.key);
            const status = isCurrent
              ? "current"
              : hintedPlanKey === plan.key
                ? "hinted"
                : null;
            const pending = payStart.loading && payPlan === plan.key;
            const isScheduled = stats?.scheduledPlan === plan.key;
            return (
              <div
                key={plan.key}
                className={
                  !plan.popular
                    ? ""
                    : threeUp
                      ? "sm:col-span-2 lg:col-span-1 lg:scale-[1.03] lg:z-10"
                      : "lg:z-10 lg:scale-[1.03]"
                }
              >
                <PlanCard
                  plan={plan}
                  billing={billing}
                  currency={currency}
                  rates={rates}
                  pricing={pricing}
                  status={status}
                  currentBadgeLabel={t("currentBadge")}
                  action={
                    isCurrent
                      ? {
                          kind: "button",
                          label: t("currentPlanButton"),
                          onClick: () => {},
                          disabled: true,
                        }
                      : isScheduled
                        ? {
                            kind: "button",
                            label: t("scheduledCancelCta"),
                            onClick: clearSchedule,
                          }
                        : change === "upgrade" && hold
                          ? null // a payment is being checked: no pay button (the notice above says why)
                        : change === "upgrade"
                          ? planCheckoutOpen
                            ? {
                                kind: "button",
                                label: pending
                                  ? t("processing")
                                  : t("planUpgradeCta", { plan: planName(plan.key) }),
                                onClick: () => openPayment(plan.key),
                                pending,
                              }
                            : null // closed: no pay button (the notice above says why)
                          : {
                              kind: "button",
                              label: t("planDowngradeCta", { plan: planName(plan.key) }),
                              onClick: () => scheduleDowngrade(plan.key),
                            }
                  }
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* ── Danger zone ─────────────────────────────────────────────────── */}
      <section className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50/40 p-5">
        <div>
          <h3 className="text-sm font-bold text-[var(--color-destructive)]">
            {t("dangerTitle")}
          </h3>
          <p className="mt-0.5 text-xs text-[var(--color-muted-foreground)]">
            {t(view?.control ? "dangerSubtitle" : "dangerSubtitleDeleteOnly")}
          </p>
        </div>
        {view && (
          <RenewalControl
            control={view.control}
            busy={busy}
            onCancel={cancelSub}
            onResume={resumeSub}
            t={t}
          />
        )}
        <div className="border-t border-red-200 pt-3">
          <p className="text-xs font-semibold text-[var(--color-foreground)]">
            {t("deleteAccountTitle")}
          </p>
          <DeleteAccountSection email={email} paidUntilDay={paidUntilDay} />
        </div>
      </section>

      {payPlan && payPlanObj && (
        <PaymentModal
          planName={planName(payPlanObj.key)}
          period={payPeriod}
          onPeriodChange={changePayPeriod}
          amount={formatMoney(resolvePrice(pricing, payPlan, payPeriod, currency), currency, locale)}
          start={payStart}
          onPay={() => void payFlow.pay({ plan: payPlan, period: payPeriod, locale, expected: { amount: resolvePrice(pricing, payPlan, payPeriod, currency), currency } })}
          supportUrl={supportUrl}
          onClose={closePayment}
        />
      )}
    </div>
  );
}

// ─── Current plan card ───────────────────────────────────────────────────────

// Checkout closed (decided on the server, the client gets a boolean): the line that
// replaces the pay buttons, with the support conversation link.
/**
 * Checkout closed: "write to us" with the support link, or, when no support
 * number is set (href null), only the sentence that stays true without it.
 */
export function CheckoutClosedNotice({
  text,
  textNoContact,
  linkLabel,
  href,
}: {
  text: string;
  textNoContact: string;
  linkLabel: string;
  href: string | null;
}) {
  if (!href) {
    return (
      <div
        role="status"
        data-testid="checkout-closed"
        className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3 rounded-2xl border border-[var(--color-border)] bg-white p-4 text-center"
      >
        <p className="text-sm text-[var(--color-foreground)]">{textNoContact}</p>
      </div>
    );
  }
  return (
    <div
      role="status"
      data-testid="checkout-closed"
      className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3 rounded-2xl border border-[var(--color-border)] bg-white p-4 text-center sm:flex-row sm:justify-between sm:text-start"
    >
      <p className="text-sm text-[var(--color-foreground)]">{text}</p>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-5 py-2 text-sm font-medium text-white shadow-sm transition-opacity hover:opacity-90"
      >
        {linkLabel}
      </a>
    </div>
  );
}

export function CurrentPlanCard({
  stats,
  view,
  statusLabel,
  planName,
  scheduledPlanName,
  fmtDate,
  busy,
  onResume,
  onRenew,
  renewPending,
  onClearSchedule,
  t,
}: {
  stats: Pick<BillingStats, "status" | "paidUntil" | "scheduledPlanAt">;
  view: RenewalView;
  statusLabel: string;
  planName: string;
  scheduledPlanName: string | null;
  fmtDate: (iso: string | null) => string;
  busy: boolean;
  onResume: () => void;
  onRenew: () => void;
  renewPending: boolean;
  onClearSchedule: () => void;
  t: ReturnType<typeof useTranslations<"DashboardBilling">>;
}) {
  const statusColor =
    stats.status === "active"
      ? "bg-emerald-100 text-emerald-700"
      : stats.status === "trialing"
        ? "bg-blue-100 text-blue-700"
        : stats.status === "cancelled" || stats.status === "trial_paused"
          ? "bg-amber-100 text-amber-700"
          : "bg-red-100 text-red-700";

  // No date, no line: "Free trial until —" reads as a bug, not as information.
  const dateLine = view.dateLine
    ? t(view.dateLine.key, { date: fmtDate(view.dateLine.date) })
    : null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="overflow-hidden rounded-2xl border border-[var(--color-border)] bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-br from-[var(--color-primary)]/[0.06] to-[#f472b6]/[0.06] p-5">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-xl text-[var(--color-foreground)]">
              {planName}
            </h2>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusColor}`}
            >
              {statusLabel}
            </span>
          </div>
          {dateLine && (
            <p className="text-sm text-[var(--color-muted-foreground)]">
              {dateLine}
            </p>
          )}
        </div>
        {view.renewButton && (
          <button
            type="button"
            onClick={onRenew}
            disabled={busy || renewPending}
            data-testid="renew-button"
            className="inline-flex items-center gap-2 rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-5 py-2 text-sm font-semibold text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {renewPending ? t("processing") : t("renewButton")}
          </button>
        )}
      </div>

      {/* Banners */}
      {scheduledPlanName && stats.scheduledPlanAt && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-5 py-3">
          <p className="text-xs text-amber-800">
            {t("scheduledBanner", {
              plan: scheduledPlanName,
              date: fmtDate(stats.scheduledPlanAt),
            })}
          </p>
          <button
            type="button"
            onClick={onClearSchedule}
            disabled={busy}
            className="text-xs font-semibold text-amber-900 underline disabled:opacity-50"
          >
            {t("scheduledCancelCta")}
          </button>
        </div>
      )}
      {view.cancelledBanner && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-5 py-3">
          <p className="text-xs text-amber-800">
            {t("cancelledBanner", { date: fmtDate(stats.paidUntil) })}
          </p>
          <button
            type="button"
            onClick={onResume}
            disabled={busy}
            className="text-xs font-semibold text-amber-900 underline disabled:opacity-50"
          >
            {t("resumeSubscription")}
          </button>
        </div>
      )}
    </motion.section>
  );
}

// ─── Danger zone: cancel / resume ────────────────────────────────────────────

export function RenewalControl({
  control,
  busy,
  onCancel,
  onResume,
  t,
}: {
  control: RenewalView["control"];
  busy: boolean;
  onCancel: () => void;
  onResume: () => void;
  t: ReturnType<typeof useTranslations<"DashboardBilling">>;
}) {
  if (control === "cancel")
    return (
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="inline-flex w-fit items-center gap-2 rounded-full border border-[var(--color-border)] bg-white px-4 py-2 text-xs font-medium text-[var(--color-foreground)] transition-colors hover:bg-[var(--color-muted)] disabled:opacity-50"
      >
        {t("cancelSubscription")}
      </button>
    );
  if (control === "resume")
    return (
      <button
        type="button"
        onClick={onResume}
        disabled={busy}
        className="inline-flex w-fit items-center gap-2 rounded-full border border-emerald-300 bg-white px-4 py-2 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-50"
      >
        {t("resumeSubscription")}
      </button>
    );
  return null;
}

// ─── Invoices table ──────────────────────────────────────────────────────────

function InvoicesTable({
  payments,
  planName,
  fmtDate,
  t,
}: {
  payments: BillingStats["payments"];
  planName: (k: string) => string;
  fmtDate: (iso: string | null) => string;
  t: ReturnType<typeof useTranslations<"DashboardBilling">>;
}) {
  const locale = useLocale();
  if (payments.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--color-border)] bg-white p-6 text-center text-xs text-[var(--color-muted-foreground)]">
        {t("invoicesEmpty")}
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--color-border)] bg-white">
      <table className="w-full text-left text-xs">
        <thead className="bg-[var(--color-muted)]/40 text-[var(--color-muted-foreground)]">
          <tr>
            <th className="px-4 py-2.5 font-semibold">{t("invoiceDate")}</th>
            <th className="px-4 py-2.5 font-semibold">{t("invoicePlan")}</th>
            <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">{t("invoicePeriod")}</th>
            <th className="px-4 py-2.5 text-right font-semibold">
              {t("invoiceAmount")}
            </th>
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} className="border-t border-[var(--color-border)]">
              <td className="px-4 py-2.5 text-[var(--color-foreground)]">
                {fmtDate(p.paidAt ?? p.createdAt)}
              </td>
              <td className="px-4 py-2.5 text-[var(--color-foreground)]">
                {planName(p.planKey)}
                {/* Narrow screens: the period goes under the plan, so the amount stays in sight. */}
                <span className="block text-[var(--color-muted-foreground)] sm:hidden">{p.period === "annual" ? t("annual") : t("monthly")}</span>
              </td>
              <td className="hidden px-4 py-2.5 text-[var(--color-muted-foreground)] sm:table-cell">
                {p.period === "annual" ? t("annual") : t("monthly")}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium text-[var(--color-foreground)]">
                {formatMoney(p.amount, p.currency === "ILS" ? "ILS" : "EUR", locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Bits ────────────────────────────────────────────────────────────────────

function SectionTitle({ title }: { title: string }) {
  return (
    <h2 className="text-sm font-bold uppercase tracking-wide text-[var(--color-foreground)]">
      {title}
    </h2>
  );
}

// ─── Payment modal (HYP iframe) ──────────────────────────────────────────────

function PaymentModal({
  planName,
  period,
  onPeriodChange,
  amount,
  start: { url, loading, error },
  onPay,
  supportUrl,
  onClose,
}: {
  planName: string;
  period: Billing;
  onPeriodChange: (p: Billing) => void;
  /** Exactly what the route charges for this plan, period and currency. */
  amount: string;
  start: PaymentStart;
  onPay: () => void;
  supportUrl: string | null;
  onClose: () => void;
}) {
  const t = useTranslations("DashboardBilling");

  // A modal dialog (lib/use-modal-dialog.ts), mounted only while open: focus
  // moves to the X on open, Escape closes through the X's `onClose`, Tab
  // stays inside, the page behind is inert, focus returns to the plan button.
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  useModalDialog(true, dialogRef, onClose, closeRef);
  // The form takes the place of the button that had the focus: the focus goes on to it.
  const formRef = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => {
    if (url) formRef.current?.focus();
  }, [url]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // On <body>: inside the layout's `relative z-10` content the window's z-50 stayed under the site header.
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className={`flex max-h-[780px] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ${url ? "h-[88vh]" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] px-5 py-4">
          <div>
            <h3 id={titleId} className="font-display text-lg text-[var(--color-foreground)]">
              {planName}
            </h3>
            <p className="mt-0.5 text-sm font-semibold text-[var(--color-primary)]">
              {amount}
              {t(period === "annual" ? "perYearSuffix" : "perMonthSuffix")}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t("close")}
            className="rounded-full p-1.5 text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
              <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="flex items-center justify-center gap-1 border-b border-[var(--color-border)] bg-[var(--color-muted)]/40 px-5 py-3">
          {(["monthly", "annual"] as const).map((opt) => {
            const active = period === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => onPeriodChange(opt)}
                className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-[var(--color-primary)] text-white shadow-sm"
                    : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
                }`}
              >
                {opt === "monthly" ? t("monthly") : t("annual")}
              </button>
            );
          })}
        </div>

        <div className="relative flex-1">
          {url ? (
            <iframe
              ref={formRef}
              key={url}
              src={url}
              title="Paiement HYP"
              allow="payment"
              className="h-full w-full border-0"
            />
          ) : (
            <div className="flex flex-col items-center gap-3 px-6 py-8 text-center">
              {/* aria-disabled, not disabled: the focus stays on it. */}
              <button
                type="button"
                onClick={onPay}
                aria-disabled={loading || undefined}
                aria-busy={loading || undefined}
                data-testid="pay-button"
                className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-5 py-2 text-sm font-semibold text-white shadow-md transition-opacity aria-disabled:opacity-60"
              >
                {loading ? t("processing") : t("payAmount", { amount })}
              </button>
              {error && <PaymentStartErrorLine error={error} supportUrl={supportUrl} className="text-sm" />}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
