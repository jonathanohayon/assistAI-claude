// ADMIN-ONLY: "Coût réel par minute" tile of the admin Finance box. Renders
// GET /api/admin/real-cost-per-minute as-is (the server computes every
// figure, lib/finance/real-cost.ts); no tenant page may import this module
// (scripts/tests/real-cost-per-minute-ui.test.ts guards it).
//
// Display rules:
//   - a null figure shows "—", never 0 (an engine with only unmeasured calls);
//   - « échantillon faible » next to the figures of a row under 20 calls;
//   - TOKEN_RATES_LABEL next to the token-priced figures (OpenAI / Gemini),
//     never next to a per-minute (xAI) one;
//   - « sans mesure » is a separate count, never folded into the figures.

import {
  LOW_SAMPLE_LABEL,
  TOKEN_RATES_LABEL,
  type RealCostResponse,
  type RealCostRow,
} from "@/lib/finance/real-cost-policy";

import { providerLabel } from "./EngineCostTable";
import { fmtInt, fmtMinutes, fmtUsdPrecise } from "./format";

export const DASH = "—";

const usd = (v: number | null) => (v === null ? DASH : fmtUsdPrecise(v));

function Tag({ kind, children }: { kind: "low-sample" | "rates"; children: string }) {
  return (
    <span
      data-tag={kind}
      className={`ml-1.5 whitespace-nowrap rounded-full border px-1.5 py-px text-[10px] font-semibold ${
        kind === "low-sample"
          ? "border-amber-300 bg-amber-50 text-amber-800"
          : "border-[var(--color-border)] bg-[var(--color-muted)]/60 text-[var(--color-muted-foreground)]"
      }`}
    >
      {children}
    </span>
  );
}

const TH = "px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]";
const TD = "px-4 py-3 text-right tabular-nums text-[var(--color-muted-foreground)]";

const rowKey = (r: RealCostRow) => `${r.provider}|${r.model ?? ""}`;

export default function RealCostTable({ data }: { data: RealCostResponse }) {
  const { rows } = data;
  if (!rows.length) {
    return (
      <div className="flex h-24 items-center justify-center rounded-2xl border border-[var(--color-border)] bg-white">
        <p className="text-sm text-[var(--color-muted-foreground)]">
          Aucun appel de {data.minCallSeconds} s ou plus sur les {data.windowDays} derniers jours.
        </p>
      </div>
    );
  }
  return (
    <div data-real-cost-table>
      <div className="overflow-hidden rounded-2xl border border-[var(--color-border)] bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-[var(--color-border)] bg-[var(--color-muted)]/40">
                <th className={`${TH} text-left`}>Moteur</th>
                <th className={`${TH} text-right`}>Appels</th>
                <th className={`${TH} text-right`}>Minutes</th>
                <th className={`${TH} text-right`}>Coût/min</th>
                <th className={`${TH} text-right`}>Moyenne/appel</th>
                <th className={`${TH} text-right`}>Médiane/appel</th>
                <th className={`${TH} text-right`}>Écart p10–p90</th>
                <th className={`${TH} text-right`}>Sans mesure</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={rowKey(r)} data-real-cost-row={rowKey(r)} className="border-b border-[var(--color-border)]/60">
                  <td className="px-4 py-3">
                    <p className="font-medium text-[var(--color-foreground)]">{providerLabel(r.provider)}</p>
                    <p data-model className="text-[12px] text-[var(--color-muted-foreground)]">
                      {r.model ?? DASH}
                    </p>
                  </td>
                  <td data-col="calls" className={TD}>
                    {fmtInt(r.calls)}
                    {r.lowSample ? <Tag kind="low-sample">{LOW_SAMPLE_LABEL}</Tag> : null}
                  </td>
                  <td data-col="minutes" className={TD}>
                    {fmtMinutes(r.minutes)}
                  </td>
                  <td data-col="per-minute" className="px-4 py-3 text-right font-medium tabular-nums text-[var(--color-foreground)]">
                    {usd(r.costPerMinuteUsd)}
                    {r.tokenPriced && r.costPerMinuteUsd !== null ? <Tag kind="rates">{TOKEN_RATES_LABEL}</Tag> : null}
                  </td>
                  <td data-col="mean" className={TD}>
                    {usd(r.meanPerCallUsd)}
                  </td>
                  <td data-col="median" className={TD}>
                    {usd(r.medianPerCallUsd)}
                  </td>
                  <td data-col="spread" className={TD}>
                    {r.p10PerCallUsd === null || r.p90PerCallUsd === null
                      ? DASH
                      : `${fmtUsdPrecise(r.p10PerCallUsd)} – ${fmtUsdPrecise(r.p90PerCallUsd)}`}
                  </td>
                  <td data-col="unmeasured" className={TD}>
                    {fmtInt(r.unmeasured)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p data-real-cost-rules className="mt-2 text-[12px] text-[var(--color-muted-foreground)]">
        Coût réel remonté par le worker, appel par appel. Coût/min = Σ coûts ÷ Σ minutes ; moyenne, médiane et
        écart (10e–90e centile) du coût par minute de chaque appel. Appels de {data.minCallSeconds} s ou plus, hors
        tests, sur les {data.windowDays} derniers jours. « Sans mesure » : appel sans coût remonté, exclu des calculs
        ({fmtInt(data.unmeasuredTotal)} au total).
      </p>
    </div>
  );
}
