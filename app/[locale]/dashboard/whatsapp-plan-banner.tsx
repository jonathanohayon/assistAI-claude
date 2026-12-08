"use client";

import { useTranslations } from "next-intl";

import { Link } from "@/i18n/navigation";

/**
 * The WhatsApp-plan banner under the dashboard header: the plan's name and
 * what it covers, then "Passer à Globale ou Premium →" to the Billing page
 * while the plan checkout is open. Closed (the plan checkout switch, decided
 * by the layout on the server; this file gets the boolean only): no upgrade link at all, no replacement text (the
 * Billing page could not sell the upgrade, so the link would be a dead end).
 */
export function WhatsappPlanBanner({ planCheckoutOpen }: { planCheckoutOpen: boolean }) {
  const t = useTranslations("Dashboard");
  return (
    <div className="relative z-10 mx-auto w-full max-w-5xl px-6 pt-4" data-whatsapp-plan-banner>
      <div className="flex flex-col items-start gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-muted)]/50 px-4 py-2.5 text-xs text-[var(--color-muted-foreground)] sm:flex-row sm:items-center sm:justify-between sm:text-sm">
        <span>
          <strong className="text-[var(--color-foreground)]">{t("whatsappPlanLabel")}</strong> {t("whatsappPlanDesc")}
        </span>
        {planCheckoutOpen && (
          <Link
            href="/dashboard/billing"
            className="whitespace-nowrap rounded-full bg-gradient-to-br from-[#be185d] to-[#be185d] px-3 py-1 text-[11px] font-medium text-white"
            data-upgrade-link
          >
            {t("upgradeLink")}
          </Link>
        )}
      </div>
    </div>
  );
}
