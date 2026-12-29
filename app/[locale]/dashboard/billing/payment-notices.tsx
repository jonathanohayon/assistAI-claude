"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { PaymentHold } from "@/lib/payment-return-state";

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
