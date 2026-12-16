"use client";

/**
 * Modal Analytics d'une campagne sortante : KPIs, graphes animés (issues,
 * sentiment, appels/jour, taux de succès) et liste des discussions avec
 * transcription + verdict critères de succès par appel.
 */

import { AnimatePresence, motion } from "motion/react";
import { useTranslations } from "next-intl";

import { useDataFetch } from "@/components/preview/preview-context";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  PolarAngleAxis,
  RadialBar,
  RadialBarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { TranscriptBubbles } from "@/components/calls/TranscriptBubbles";
import { useModalDialog } from "@/lib/use-modal-dialog";
import type { CapturedView } from "@/lib/campaigns/capture";
import type { ExtractionField } from "@/lib/campaigns/constants";

import { CapturedCountChip, CapturedFromConversation } from "./captured-from-conversation";

type Call = {
  id: string;
  phoneNumber: string;
  outcome: string;
  durationSeconds: number;
  success: string | null;
  sentiment: string | null;
  summary: string;
  transcript: Array<{ role: "user" | "assistant"; text: string }>;
  createdAt: string;
  /** Present only when the server's capture switch is on (results-call-view.ts); null = no attempt recorded. */
  captured?: CapturedView;
};

interface Results {
  campaign: { id: string; name: string; objective: string; successCriteria: string };
  aggregates: {
    total: number;
    connected: number;
    success: number;
    partial: number;
    successRate: number;
    avgDurationSec: number;
    totalMinutes: number;
    byOutcome: Record<string, number>;
    bySentiment: Record<string, number>;
    perDay: { date: string; count: number }[];
    analyzedNow: number;
    pendingAnalysis: number;
  };
  calls: Call[];
}

const OUTCOME_COLORS: Record<string, string> = {
  connected: "#16a34a",
  no_answer: "#f59e0b",
  voicemail: "#6366f1",
  busy: "#a855f7",
  failed: "#ef4444",
};
const SENTIMENT_COLORS: Record<string, string> = {
  positive: "#16a34a",
  neutral: "#94a3b8",
  negative: "#ef4444",
};
const SUCCESS_COLORS: Record<string, string> = {
  success: "#16a34a",
  partial: "#f59e0b",
  fail: "#ef4444",
};

// The success verdict and the sentiment are both an LLM's reading of the
// transcript (lib/campaigns/analyze.ts), so one shared explainer is referenced
// (aria-describedby) by every figure built on either.
const ESTIMATED_HINT_ID = "campaign-estimated-hint";

const fmtDuration =(s: number) =>
  s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "—";

export function CampaignAnalytics({
  campaignId,
  campaignName,
  asUserId,
  onClose,
  extractionSchema = [],
  captureOn = false,
}: {
  campaignId: string;
  campaignName: string;
  asUserId?: string;
  onClose: () => void;
  /** The campaign's CURRENT fields-to-capture schema: labels and order of the captured block. */
  extractionSchema?: ExtractionField[];
  /** The server's CAMPAIGN_CAPTURE switch as one boolean (server page); off = no captured block. */
  captureOn?: boolean;
}) {
  const t = useTranslations("DashboardCampaigns");
  // Preview (F2): the sample source instead of the network.
  const dataFetch = useDataFetch();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);

  const [data, setData] = useState<Results | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [openCall, setOpenCall] = useState<string | null>(null);

  const load = useCallback(async () => {
    const qs = asUserId ? `?asUserId=${encodeURIComponent(asUserId)}` : "";
    try {
      const res = await dataFetch(
        `/api/dashboard/campaigns/${campaignId}/results${qs}`,
      );
      if (!res.ok) throw new Error("load");
      setData((await res.json()) as Results);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [campaignId, asUserId, dataFetch]);

  // A modal dialog through lib/use-modal-dialog.ts (mounted = open): focus on its close button, every
  // Tab trapped, Escape closes, focus back on the « analytics » button that opened it, and everything
  // behind inert: the campaigns workspace too when it opens over it (a stacked dialog).
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  useModalDialog(mounted, dialogRef, onClose, closeRef);

  // Open: lock the page scroll.
  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const outcomeLabel = useCallback(
    (o: string) => t(`outcome_${o}` as "outcome_connected"),
    [t],
  );

  const outcomeData = useMemo(
    () =>
      data
        ? Object.entries(data.aggregates.byOutcome).map(([k, v]) => ({
            key: k,
            name: outcomeLabel(k),
            value: v,
          }))
        : [],
    [data, outcomeLabel],
  );
  const sentimentData = useMemo(
    () =>
      data
        ? Object.entries(data.aggregates.bySentiment).map(([k, v]) => ({
            key: k,
            name: t(`estimatedSentiment_${k}` as "estimatedSentiment_positive"),
            value: v,
          }))
        : [],
    [data, t],
  );

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4">
        <motion.div
          className="absolute inset-0 bg-[#0f172a]/55 backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        />
        <motion.div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label={campaignName}
          tabIndex={-1}
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 300, damping: 30 }}
          className="relative z-10 flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl bg-[#f8fafc] shadow-2xl sm:h-[88vh] sm:rounded-3xl"
        >
          {/* Header */}
          <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-[#4f46e5] via-[#7c3aed] to-[#db2777] px-6 py-4 text-white">
            <div aria-hidden className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-white/15 blur-2xl" />
            <div className="relative flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/75">
                  <span>📊</span>
                  {t("analyticsKicker")}
                </div>
                <h3 className="truncate text-lg font-extrabold tracking-tight">
                  {campaignName}
                </h3>
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label={t("close")}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 transition hover:bg-white/15 hover:text-white"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
            {loading ? (
              <div className="flex h-full items-center justify-center text-sm text-[#64748b]">
                <span className="me-2 inline-block h-4 w-4 animate-spin rounded-full border-2 border-[#e2e8f0] border-t-[#7c3aed]" />
                {t("analyticsLoading")}
              </div>
            ) : error || !data ? (
              <div className="flex h-full items-center justify-center text-sm text-[#dc2626]">
                {t("analyticsError")}
              </div>
            ) : data.aggregates.total === 0 ? (
              <div className="flex h-full items-center justify-center text-center text-sm text-[#64748b]">
                {t("analyticsEmpty")}
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                {data.aggregates.pendingAnalysis > 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] text-amber-800">
                    {t("analyticsPending", { count: data.aggregates.pendingAnalysis })}
                  </div>
                )}

                {/* KPIs */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Kpi label={t("kpiTotal")} value={String(data.aggregates.total)} />
                  <Kpi label={t("kpiConnected")} value={String(data.aggregates.connected)} tone="text-[#16a34a]" />
                  {/* AI-judged (an LLM reads the transcript against the success
                      criteria), not a recorded action: labelled as an estimate. */}
                  <Kpi
                    label={t("kpiEstimatedSuccessRate")}
                    value={`${data.aggregates.successRate}%`}
                    tone="text-[#7c3aed]"
                    describedBy={ESTIMATED_HINT_ID}
                  />
                  <Kpi label={t("kpiAvgDuration")} value={fmtDuration(data.aggregates.avgDurationSec)} />
                </div>
                {/* One explainer, where the first estimated figure appears; its
                    copy names both success and sentiment, the two AI judgments. */}
                <p
                  id={ESTIMATED_HINT_ID}
                  className="-mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-[#64748b]"
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-px h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <circle cx="8" cy="8" r="6.5" />
                    <path d="M8 7v4M8 4.75v.5" strokeLinecap="round" />
                  </svg>
                  <span>{t("estimatedHint")}</span>
                </p>

                {/* Graphes */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <ChartCard title={t("chartEstimatedSuccess")} describedBy={ESTIMATED_HINT_ID}>
                    <ResponsiveContainer width="100%" height={200}>
                      <RadialBarChart
                        innerRadius="70%"
                        outerRadius="100%"
                        data={[{ name: "s", value: data.aggregates.successRate, fill: "#7c3aed" }]}
                        startAngle={90}
                        endAngle={-270}
                      >
                        <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
                        <RadialBar dataKey="value" cornerRadius={12} background />
                      </RadialBarChart>
                    </ResponsiveContainer>
                    <p className="-mt-[120px] text-center text-3xl font-extrabold text-[#7c3aed]">
                      {data.aggregates.successRate}%
                    </p>
                    <p className="mt-[88px] text-center text-[11px] text-[#94a3b8]">
                      {t("estimatedSuccessOnConnected", { n: data.aggregates.success, total: data.aggregates.connected })}
                    </p>
                  </ChartCard>

                  <ChartCard title={t("chartOutcomes")}>
                    <DonutChart data={outcomeData} colorFor={(k) => OUTCOME_COLORS[k] ?? "#94a3b8"} emptyLabel={t("chartEmpty")} />
                  </ChartCard>

                  {/* Sentiment is AI-judged too: same estimate label, same explainer. */}
                  <ChartCard title={t("chartEstimatedSentiment")} describedBy={ESTIMATED_HINT_ID}>
                    <DonutChart data={sentimentData} colorFor={(k) => SENTIMENT_COLORS[k] ?? "#94a3b8"} emptyLabel={t("chartEmpty")} />
                  </ChartCard>
                </div>

                <ChartCard title={t("chartPerDay")}>
                  {data.aggregates.perDay.length === 0 ? (
                    <p className="py-8 text-center text-[12px] text-[#94a3b8]">{t("chartEmpty")}</p>
                  ) : (
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={data.aggregates.perDay}>
                        <XAxis
                          dataKey="date"
                          tickFormatter={(d: string) => d.slice(5).replace("-", "/")}
                          tick={{ fill: "#94a3b8", fontSize: 11 }}
                          tickLine={false}
                          axisLine={false}
                        />
                        <YAxis allowDecimals={false} tick={{ fill: "#94a3b8", fontSize: 11 }} tickLine={false} axisLine={false} width={28} />
                        <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
                        <Bar dataKey="count" fill="#7c3aed" radius={[6, 6, 0, 0]} maxBarSize={40} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </ChartCard>

                {/* Conversations */}
                <div>
                  <h4 className="mb-2 text-[13px] font-bold text-[#18181b]">
                    {t("conversationsTitle", { count: data.calls.length })}
                  </h4>
                  <div className="flex flex-col gap-2">
                    {data.calls.map((c) => (
                      <ConversationRow
                        key={c.id}
                        call={c}
                        open={openCall === c.id}
                        onToggle={() => setOpenCall(openCall === c.id ? null : c.id)}
                        outcomeLabel={outcomeLabel}
                        t={t}
                        extractionSchema={extractionSchema}
                        captureOn={captureOn}
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>,
    document.body,
  );
}

function Kpi({
  label,
  value,
  tone,
  describedBy,
}: {
  label: string;
  value: string;
  tone?: string;
  describedBy?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      aria-describedby={describedBy}
      className="rounded-2xl border border-[#e2e8f0] bg-white p-4 text-center"
    >
      <p className={`text-2xl font-extrabold ${tone ?? "text-[#18181b]"}`}>{value}</p>
      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#94a3b8]">
        {label}
      </p>
    </motion.div>
  );
}

function ChartCard({
  title,
  describedBy,
  children,
}: {
  title: string;
  describedBy?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      role={describedBy ? "group" : undefined}
      aria-label={describedBy ? title : undefined}
      aria-describedby={describedBy}
      className="overflow-hidden rounded-2xl border border-[#e2e8f0] bg-white p-4"
    >
      <p className="mb-2 text-[12px] font-bold text-[#334155]">{title}</p>
      {children}
    </motion.div>
  );
}

function DonutChart({
  data,
  colorFor,
  emptyLabel,
}: {
  data: { key: string; name: string; value: number }[];
  colorFor: (k: string) => string;
  emptyLabel: string;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (total === 0)
    return <p className="py-8 text-center text-[12px] text-[#94a3b8]">{emptyLabel}</p>;
  return (
    <div>
      <ResponsiveContainer width="100%" height={150}>
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="82%" paddingAngle={2}>
            {data.map((d) => (
              <Cell key={d.key} fill={colorFor(d.key)} />
            ))}
          </Pie>
          <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
      <div className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-1">
        {data.map((d) => (
          <span key={d.key} className="inline-flex items-center gap-1 text-[11px] text-[#64748b]">
            <span className="h-2 w-2 rounded-full" style={{ background: colorFor(d.key) }} />
            {d.name} ({d.value})
          </span>
        ))}
      </div>
    </div>
  );
}

function ConversationRow({
  call,
  open,
  onToggle,
  outcomeLabel,
  t,
  extractionSchema,
  captureOn,
}: {
  call: Call;
  open: boolean;
  onToggle: () => void;
  outcomeLabel: (o: string) => string;
  t: ReturnType<typeof useTranslations<"DashboardCampaigns">>;
  extractionSchema: ExtractionField[];
  captureOn: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[#e2e8f0] bg-white">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-[44px] w-full flex-wrap items-center gap-x-2 gap-y-1.5 px-3.5 py-2.5 text-start transition hover:bg-[#f8fafc]"
      >
        <span dir="ltr" className="font-mono text-[12px] text-[#18181b]">{call.phoneNumber}</span>
        <span
          className="whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
          style={{ background: OUTCOME_COLORS[call.outcome] ?? "#94a3b8" }}
        >
          {outcomeLabel(call.outcome)}
        </span>
        {call.success && (
          <span
            className="whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold text-white"
            style={{ background: SUCCESS_COLORS[call.success] ?? "#94a3b8" }}
          >
            {t(`estimatedSuccess_${call.success}` as "estimatedSuccess_success")}
          </span>
        )}
        {call.sentiment && (
          <span
            className="whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold"
            style={{
              background: `${SENTIMENT_COLORS[call.sentiment]}1a`,
              color: SENTIMENT_COLORS[call.sentiment],
            }}
          >
            {t(`estimatedSentiment_${call.sentiment}` as "estimatedSentiment_positive")}
          </span>
        )}
        <CapturedCountChip schema={extractionSchema} captured={call.captured} captureOn={captureOn} />
        {/* Duration + chevron stay together when the badges wrap on a phone. */}
        <span className="ms-auto flex items-center gap-2 text-[11px] text-[#94a3b8]">
          {fmtDuration(call.durationSeconds)}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden border-t border-[#f1f5f9]"
          >
            <div className="px-3.5 py-3">
              {call.summary && (
                <p className="mb-2 rounded-lg bg-[#f8fafc] px-3 py-2 text-[12px] text-[#475569]">
                  {call.summary}
                </p>
              )}
              <CapturedFromConversation
                schema={extractionSchema}
                captured={call.captured}
                captureOn={captureOn}
              />
              {call.transcript.length === 0 ? (
                <p className="text-[12px] italic text-[#94a3b8]">{t("noTranscript")}</p>
              ) : (
                <TranscriptBubbles
                  turns={call.transcript.map((m) => ({ fromAgent: m.role === "assistant", text: m.text }))}
                />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
