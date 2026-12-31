"use client";

// A campaign of the call-centres app, as the dashboard shows it: how far it
// is, and a pause. Everything else is done in the app, and refused here.

import { useState } from "react";
import { useTranslations } from "next-intl";

import { useDataFetch } from "@/components/preview/preview-context";
import type { CampaignStats } from "@/lib/campaigns/types";

import { CountTile } from "./campaign-launch";

type Action = "pause" | "lift";

/** The one button there is, or none. An admin acting for the account also holds a paused campaign, and lifts it, even once it is over: it holds the others too. */
export function managedAction({ status, pausedByAdmin, forCustomer }: { status: string; pausedByAdmin: boolean; forCustomer: boolean }): { action: Action; label: "pauseCta" | "campaignBrakeCta" | "campaignLiftCta" } | null {
  if (forCustomer && pausedByAdmin && status !== "running") return { action: "lift", label: "campaignLiftCta" };
  if (status !== "running" && status !== "paused") return null;
  if (forCustomer) return { action: "pause", label: "campaignBrakeCta" };
  return status === "running" ? { action: "pause", label: "pauseCta" } : null;
}

export function ManagedCampaign({
  campaignId,
  asUserId,
  isAdmin,
  status,
  pausedByAdmin,
  stats,
  onChanged,
}: {
  campaignId: string;
  asUserId?: string;
  isAdmin: boolean;
  status: string;
  pausedByAdmin: boolean;
  stats?: CampaignStats;
  onChanged: (status: string) => void;
}) {
  const t = useTranslations("DashboardCampaigns");
  const dataFetch = useDataFetch();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const offered = managedAction({ status, pausedByAdmin, forCustomer: isAdmin && !!asUserId });

  const act = async (action: Action) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
      const res = await dataFetch(`/api/dashboard/campaigns/${campaignId}/status${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("status");
      onChanged(((await res.json()) as { campaign: { status: string } }).campaign.status);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[#e2e8f0] bg-white px-5 py-4">
        <p className="text-[14px] font-bold text-[#18181b]">{t("campaignManagedTitle")}</p>
        <p className="mt-1 text-[13px] text-[#475569]">{t("campaignManagedBody")}</p>
        {pausedByAdmin && status === "paused" && (
          <p role="status" className="mt-3 rounded-xl border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-[12px] font-semibold text-[#92400e]">
            {t("campaignPausedByAdmin")}
          </p>
        )}
        {offered && (
          <button
            type="button"
            onClick={() => void act(offered.action)}
            disabled={busy}
            className="mt-4 rounded-xl border border-[#fdba74] bg-white px-5 py-2.5 text-[13px] font-bold text-[#c2410c] transition hover:bg-[#fff7ed] disabled:opacity-50"
          >
            {t(offered.label)}
          </button>
        )}
        {failed && (
          <p role="alert" className="mt-2 text-[12px] font-semibold text-[#b91c1c]">
            {t("campaignManagedError")}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <CountTile label={t("detailQueued")} value={stats?.queued ?? 0} tone="text-[#64748b]" />
        <CountTile label={t("detailInFlight")} value={stats?.inFlight ?? 0} tone="text-[#ea580c]" />
        <CountTile label={t("detailDone")} value={stats?.done ?? 0} tone="text-[#3730a3]" />
        <CountTile label={t("detailConnected")} value={stats?.connected ?? 0} tone="text-[#16a34a]" />
      </div>
    </div>
  );
}
