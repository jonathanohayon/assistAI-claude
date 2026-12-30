"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { PaymentHold } from "@/lib/payment-return-state";
import type { PaymentStartError } from "@/lib/payment-start-error";
import { showInView } from "@/lib/show-in-view";

const BOX = "rounded-xl border border-[var(--color-border)] bg-white px-4 py-3 text-sm text-[var(--color-foreground)]";

/**
 * A payment we are checking (lib/payment-return-state.ts): its sentence and
 * the support link, when one is set. `checking` names the subscription,
 * `review` does not.
 */
export function PaymentHoldNotice({ hold, supportUrl }: { hold: PaymentHold; supportUrl: string | null }) {
  const t = useTranslations("DashboardBilling");
  const tSupport = useTranslations("Support");
  return (
    <div role="status" data-payment-hold={hold} className={BOX}>
      <p>{t(hold === "checking" ? "paymentChecking" : "paymentReview")}</p>
      {supportUrl && (
        <a href={supportUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center font-medium underline underline-offset-4">
          {tSupport("waLabel")}
        </a>
      )}
    </div>
  );
}

/** What the payment page answered: paid, failed or cancelled. One look on the billing page and on the gate over it. */
export function PaymentResultLine({ kind, children }: { kind: "ok" | "err" | "info"; children: ReactNode }) {
  return (
    <p
      role="status"
      data-payment-result={kind}
      className={`rounded-xl border px-4 py-2.5 text-xs ${
        kind === "ok"
          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
          : kind === "err"
            ? "border-red-200 bg-red-50 text-red-700"
            : "border-[var(--color-border)] bg-white text-[var(--color-muted-foreground)]"
      }`}
    >
      {children}
    </p>
  );
}

/** An order was opened a short while ago and has no result: a question, never a block (the pay buttons stay). */
export function RecentOrderNotice() {
  const t = useTranslations("DashboardBilling");
  return (
    <p role="status" data-recent-order="" className={BOX}>
      {t("recentOrder")}
    </p>
  );
}

const TOO_MANY = {
  too_many: ["paymentTooMany", "paymentTooManyNoContact"],
  too_many_today: ["paymentTooManyToday", "paymentTooManyTodayNoContact"],
} as const;

/** The payment page could not open (lib/payment-start-error.ts). « Write to us » only with the link that does it. */
export function PaymentStartErrorLine({ error, supportUrl, className }: { error: PaymentStartError; supportUrl: string | null; className: string }) {
  const t = useTranslations("DashboardBilling");
  const tSupport = useTranslations("Support");
  const contact = error === "failed" || error === "amount_changed" ? null : supportUrl;
  return (
    <div ref={showInView} role="alert" data-payment-start-error={error} className={`scroll-mb-4 ${className}`}>
      {error === "amount_changed" ? (
        <p className="font-medium text-[var(--color-foreground)]">{t("paymentAmountChanged")}</p>
      ) : (
        <p className="text-red-600">{t(error === "failed" ? "paymentFailed" : TOO_MANY[error][contact ? 0 : 1])}</p>
      )}
      {contact && (
        <a href={contact} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-11 items-center font-medium text-[var(--color-foreground)] underline underline-offset-4">
          {tSupport("waLabel")}
        </a>
      )}
    </div>
  );
}
