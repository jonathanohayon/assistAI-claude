"use client";

// ADMIN-ONLY: loads the "Coût réel par minute" tile (its own fixed 30-day
// window, independent of the page's granularity) and renders RealCostTable.

import { useEffect, useState } from "react";

import type { RealCostResponse } from "@/lib/finance/real-cost-policy";

import RealCostTable from "./RealCostTable";

export default function RealCostSection() {
  const [data, setData] = useState<RealCostResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/real-cost-per-minute", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as RealCostResponse;
        if (live) setData(json);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div>
      <h3 className="mb-2 font-display text-sm font-semibold text-[var(--color-foreground)]">
        Coût réel par minute (30 derniers jours)
      </h3>
      {failed ? (
        <p className="text-[12px] text-red-600">Impossible de charger le coût réel par minute.</p>
      ) : data ? (
        <RealCostTable data={data} />
      ) : (
        <div className="h-24 animate-pulse rounded-2xl border border-[var(--color-border)] bg-[var(--color-muted)]/40" />
      )}
    </div>
  );
}
