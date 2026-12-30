"use client";

// B1: the order / renew button of the vox billing page and its confirmation:
// every line and the total, as the order route computed them, before the
// payment page. The steps are order-flow.ts's; the route decides everything.
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import { showInView } from "@/lib/show-in-view";

import { Button } from "./Button";
import { Dialog } from "./Dialog";
import type { VoxLocale } from "./locales";
import { createOrderFlow, type VoxOrderState } from "./order-flow";
import { Panel, PanelRow } from "./Panel";
import { formatPaymentAmount } from "./payment-amount";

/** The refusals followed by the contact link (when there is one): the link itself says « write to us ». */
const WITH_CONTACT: readonly string[] = ["general", "overage_currency", "too_many", "too_many_today"];

export function OrderPlan({ locale, renew, oneOff, contact }: { locale: VoxLocale; renew: boolean; /** Nothing renews by itself (lib/billing/auto-renew.ts). */ oneOff: boolean; contact: { href: string; label: string } | null }) {
  const t = useTranslations("Vox.account.billing.order");
  const [state, setState] = useState<VoxOrderState | null>(null);
  const [flow] = useState(() => createOrderFlow({ locale, fetchImpl: (...a) => fetch(...a), leave: (url) => window.location.assign(url), onChange: setState }));
  const { quote, open, busy, updated, error } = state ?? flow.get();
  // Back from the payment page through the browser's cache: an order is waiting now, so the page is read again.
  useEffect(() => {
    const shown = (e: PageTransitionEvent) => {
      if (e.persisted && flow.get().busy) window.location.reload();
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [flow]);

  const money = (amount: number, currency: string) => formatPaymentAmount(amount, currency, locale);
  return (
    <div data-order-plan="">
      {/* aria-disabled, not disabled: the focus stays on it and comes back to it when the dialog closes. */}
      <Button onClick={() => void flow.start()} aria-disabled={busy || undefined} aria-busy={busy || undefined} data-order-open="">
        {t(renew ? "renew" : "subscribe")}
      </Button>
      <div role="alert">
        {error ? (
          <p ref={showInView} className="vx-note vx-billing__order-error" data-order-error={error.kind}>
            {error.kind === "overage_currency" ? t("error.overage_currency", { amount: money(error.amount, error.currency) }) : t(`error.${error.kind}`)}
            {contact && WITH_CONTACT.includes(error.kind) ? (
              <>
                {" "}
                <a className="vx-lnk" href={contact.href} target="_blank" rel="noopener noreferrer">
                  {contact.label}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      <Dialog
        open={open}
        onClose={flow.close}
        title={t("dialog.title")}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={flow.close}>
              {t("dialog.cancel")}
            </Button>
            {quote ? (
              <Button size="sm" onClick={() => void flow.pay()} aria-disabled={busy || undefined} aria-busy={busy || undefined} data-order-pay="">
                {t("dialog.pay", { amount: money(quote.amount, quote.currency) })}
              </Button>
            ) : null}
          </>
        }
      >
        {quote ? (
          <>
            <Panel title={t("dialog.lines")}>
              <PanelRow label={t("dialog.plan")} hint={quote.plan.minutes !== null ? t("dialog.minutes", { n: quote.plan.minutes }) : undefined}>
                {money(quote.plan.amount, quote.currency)}
              </PanelRow>
              {quote.overage.map((o, i) => (
                <PanelRow key={i} label={t("dialog.overage")} hint={t("dialog.overageMinutes", { n: o.minutes })} data-order-overage="">
                  {money(o.amount, quote.currency)}
                </PanelRow>
              ))}
              <PanelRow label={t("dialog.total")}>
                <strong data-order-total="">{money(quote.amount, quote.currency)}</strong>
              </PanelRow>
            </Panel>
            <div className="vx-billing__order-notes">
              <p className="vx-note" role="status" data-order-updated={updated ? "" : undefined}>
                {updated ? t(updated === "amount" ? "dialog.updated" : "dialog.updatedTerms") : quote.changed ? t("dialog.changed") : null}
              </p>
              <p className="vx-note">
                {t("dialog.secure")}
                {oneOff ? ` ${t("dialog.oneOff")}` : null}
              </p>
            </div>
          </>
        ) : null}
      </Dialog>
    </div>
  );
}
