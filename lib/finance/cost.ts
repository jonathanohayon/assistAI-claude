// Moteur de calcul des coûts (admin Finance) — SERVER-ONLY.
//
// Agrège l'usage RÉEL déjà persisté (durées d'appels inbound/outbound,
// messages WhatsApp via events, nombre de numéros loués) et le multiplie par
// la rate card (lib/finance/rates.ts) pour produire un coût par catégorie,
// par bucket temporel (jour/mois/an), global ou par tenant. Le revenu vient
// de paymentOrders (payé) converti en USD → marge.
//
// OpenAI : si des events `openai_usage` existent (tokens réels streamés par
// le worker), on facture aux taux par token ; sinon on ESTIME via les
// minutes d'appel × openaiUsdPerMinute. `estimated` reflète ce fallback.

import { and, type AnyColumn, eq, gte, inArray, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  calls,
  campaignCalls,
  events,
  paymentOrders,
  phoneNumbers,
  users,
} from "@/lib/db/schema";
import { engineBreakdown, type EngineCost, type EngineUsageRow } from "@/lib/finance/by-engine";
import { openaiCostUsd } from "@/lib/finance/openai-cost";
import { type CostRates } from "@/lib/finance/rates";
import { accountSite } from "@/lib/site-url";
import type { Site } from "@/lib/sites";
import { notTryAccount } from "@/lib/voice-try/predicate";
import { TRY_ACCOUNT_ID } from "@/lib/voice-try/ids";

export type Granularity = "day" | "month" | "year";

const WHATSAPP_SENT_EVENTS = [
  "whatsapp_sent_client",
  "whatsapp_sent_owner",
] as const;
export const OPENAI_USAGE_EVENT = "openai_usage";
// Usage rows are posted by the worker for every engine (event name kept for
// history). OpenAI rows (no provider, or "openai") are priced from their
// tokens at the OpenAI rate card; Gemini / Grok rows carry their own costUsd
// (their pricing differs: Gemini per token at Google's rates, Grok per
// minute) and are added as-is, never re-priced with OpenAI rates.
const OPENAI_ROW = sql`coalesce(${events.metadata}->>'provider', 'openai') = 'openai'`;
// Inbound seconds: the real call duration (calls.duration_seconds, set by the
// worker since the billing work) when present; the old transcript-length
// estimate (6 s per turn) only for older rows without it.
const INBOUND_SECONDS_SQL = sql<number>`coalesce(sum(case when ${calls.durationSeconds} > 0 then ${calls.durationSeconds} else jsonb_array_length(${calls.transcript}) * 6 end),0)::int`;
// Successful call transfers (worker event, metadata.ok = true).
const TRANSFER_OK = and(
  eq(events.event, "call_transfer"),
  sql`${events.metadata}->>'ok' = 'true'`,
);

export interface CategoryCost {
  openai: number;
  twilioVoice: number;
  twilioNumbers: number;
  whatsapp: number;
  infra: number;
  total: number;
}

export interface CostBucket extends CategoryCost {
  /** Début du bucket, format "YYYY-MM-DD" (parsable côté chart). */
  period: string;
  revenueUsd: number;
  marginUsd: number;
}

export interface TenantCost {
  userId: string;
  email: string;
  /** SITE8: the account's site (the same e-mail may hold one account per site). */
  site: Site;
  displayName: string;
  plan: string;
  cost: CategoryCost;
  revenueUsd: number;
  marginUsd: number;
}

export interface UsageTotals {
  inboundMinutes: number;
  outboundMinutes: number;
  whatsappMessages: number;
  activeNumbers: number;
  openaiInputTokens: number;
  openaiOutputTokens: number;
  /** true si des tokens OpenAI réels ont été trouvés (sinon coût estimé). */
  tokensTracked: boolean;
}

export interface FinanceStatsBase {
  scope: "global" | "user";
  currency: "USD";
  range: { from: string; to: string };
  granularity: Granularity;
  /** true tant que le coût OpenAI est estimé depuis les minutes. */
  estimated: boolean;
  totals: CategoryCost;
  revenueUsd: number;
  marginUsd: number;
  series: CostBucket[];
  byCategory: { category: string; amount: number }[];
  byPlan: { plan: string; amount: number }[];
  tenants: TenantCost[];
  usage: UsageTotals;
}

/** The vox real-voice try's own line (#669): never in the customer totals. */
export const VOICE_TRY_FINANCE_LABEL = "Essai voix (site vox)";
export interface VoiceTryFinanceLine {
  label: typeof VOICE_TRY_FINANCE_LABEL;
  minutes: number;
  cost: CategoryCost;
}

/** The call-center demo's voice try: its own line, never in any other figure. */
export const CC_VOICE_TRY_FINANCE_LABEL = "Essai voix (démo centres d'appels)";
export interface CcVoiceTryFinanceLine {
  label: typeof CC_VOICE_TRY_FINANCE_LABEL;
  minutes: number;
  cost: CategoryCost;
}

/**
 * The admin finance response: the historic keys + the per-engine breakdown
 * (E3) + (GLOBAL scope only) the vox try account's own line (#669), whose
 * minutes and cost are kept OUT of every other figure of the global view.
 */
export interface FinanceStats extends FinanceStatsBase {
  byEngine: EngineCost[];
  voiceTry?: VoiceTryFinanceLine;
  /** GLOBAL scope only, and only when the window holds such usage. */
  ccVoiceTry?: CcVoiceTryFinanceLine;
}

// ── Helpers ─────────────────────────────────────────────────────────

const DAYS_PER_MONTH = 30.4;

function monthsForGranularity(g: Granularity): number {
  if (g === "year") return 12;
  if (g === "month") return 1;
  return 1 / DAYS_PER_MONTH; // day
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function periodKey(d: Date, g: Granularity): string {
  const y = d.getUTCFullYear();
  if (g === "year") return `${y}-01-01`;
  if (g === "month") return `${y}-${pad(d.getUTCMonth() + 1)}-01`;
  return `${y}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Liste ordonnée des clés de bucket couvrant [from, to). */
function buildBucketKeys(from: Date, to: Date, g: Granularity): string[] {
  const keys: string[] = [];
  const cur = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  if (g === "month") cur.setUTCDate(1);
  if (g === "year") {
    cur.setUTCMonth(0);
    cur.setUTCDate(1);
  }
  let guard = 0;
  while (cur < to && guard++ < 5000) {
    keys.push(periodKey(cur, g));
    if (g === "day") cur.setUTCDate(cur.getUTCDate() + 1);
    else if (g === "month") cur.setUTCMonth(cur.getUTCMonth() + 1);
    else cur.setUTCFullYear(cur.getUTCFullYear() + 1);
  }
  return keys;
}

export interface RawUsage {
  inboundSeconds: number;
  outboundSeconds: number;
  whatsappMessages: number;
  openaiInputTokens: number;
  openaiOutputTokens: number;
  openaiCachedTokens: number;
  openaiUsageRows: number;
  /** Call seconds already priced by real tokens (usage events' durationSeconds). */
  openaiCoveredSeconds: number;
  /** Cost reported by the worker for non-OpenAI engines (Gemini, Grok), USD. */
  otherEngineCostUsd: number;
  numbersActive: number;
  /** Successful call transfers (each adds an estimated bridged leg). */
  transfers: number;
}

const ZERO_USAGE: RawUsage = {
  inboundSeconds: 0,
  outboundSeconds: 0,
  whatsappMessages: 0,
  openaiInputTokens: 0,
  openaiOutputTokens: 0,
  openaiCachedTokens: 0,
  openaiUsageRows: 0,
  openaiCoveredSeconds: 0,
  otherEngineCostUsd: 0,
  numbersActive: 0,
  transfers: 0,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Coût par catégorie pour un usage donné sur `months` mois. */
export function costFromUsage(
  u: RawUsage,
  rates: CostRates,
  months: number,
  opts: { includeInfra: boolean },
): CategoryCost {
  const inboundMin = u.inboundSeconds / 60;
  const outboundMin = u.outboundSeconds / 60;

  const openai = openaiCostUsd(u, rates);

  // Transferred calls: estimated bridged time, billed on BOTH legs (the
  // inbound leg stays up while Twilio's new outbound leg rings the business).
  const transferMin = u.transfers * rates.transferAvgMinutes;
  const twilioVoice =
    inboundMin * rates.twilioInboundUsdPerMinute +
    outboundMin * rates.twilioOutboundUsdPerMinute +
    transferMin * (rates.twilioInboundUsdPerMinute + rates.twilioOutboundUsdPerMinute);
  const twilioNumbers = u.numbersActive * rates.twilioNumberUsdPerMonth * months;
  const whatsapp = u.whatsappMessages * rates.whatsappUsdPerMessage;
  const infra = opts.includeInfra ? rates.infraUsdPerMonth * months : 0;

  const total = openai + twilioVoice + twilioNumbers + whatsapp + infra;
  return {
    openai: round2(openai),
    twilioVoice: round2(twilioVoice),
    twilioNumbers: round2(twilioNumbers),
    whatsapp: round2(whatsapp),
    infra: round2(infra),
    total: round2(total),
  };
}

function revenueToUsd(
  amount: number,
  currency: string,
  rates: CostRates,
): number {
  if (currency === "EUR") return amount * rates.eurToUsd;
  if (currency === "ILS") return amount * rates.ilsToUsd;
  return amount; // suppose déjà USD
}

// ── Engine ──────────────────────────────────────────────────────────

interface FinanceArgs {
  rates: CostRates;
  from: Date;
  to: Date;
  granularity: Granularity;
  userId?: string | null;
}

/**
 * The admin finance response: computeFinanceStatsBase (the historic
 * computation, untouched) + `byEngine` appended last. Additive: the response
 * minus byEngine is exactly the base (scripts/tests/finance-by-engine-db.test.ts).
 */
export async function computeFinanceStats(args: FinanceArgs): Promise<FinanceStats> {
  let buckets: RawUsage[] = [];
  const [base, groups, voiceTry, ccVoiceTry] = await Promise.all([
    computeFinanceStatsBase(args, (m) => {
      buckets = [...m.values()];
    }),
    loadEngineUsage(args),
    args.userId ? Promise.resolve(null) : computeVoiceTryLine(args),
    args.userId ? Promise.resolve(null) : computeCcVoiceTryLine(args),
  ]);
  const out: FinanceStats = { ...base, byEngine: engineBreakdown(groups, buckets, args.rates) };
  return { ...out, ...(voiceTry ? { voiceTry } : {}), ...(ccVoiceTry ? { ccVoiceTry } : {}) };
}

/**
 * The demo try's own line, from its events (lib/cc-voice-try/events.ts), which
 * no other figure reads: the engine's cost only (a browser talk, no telephony).
 * Null when the window holds none.
 */
async function computeCcVoiceTryLine({ from, to, rates }: FinanceArgs): Promise<CcVoiceTryFinanceLine | null> {
  const total = (key: string) => sql<number>`coalesce(sum((${events.metadata}->>${key})::numeric),0)::float8`;
  const openai = (key: string) => sql<number>`coalesce(sum((${events.metadata}->>${key})::numeric) filter (where ${OPENAI_ROW}),0)::float8`;
  const [row] = await db
    .select({
      rows: sql<number>`count(*)::int`,
      seconds: total("durationSeconds"),
      inTok: openai("inputTokens"),
      outTok: openai("outputTokens"),
      cachedTok: openai("cachedTokens"),
      otherCost: sql<number>`coalesce(sum((${events.metadata}->>'costUsd')::numeric) filter (where not ${OPENAI_ROW}),0)::float8`,
    })
    .from(events)
    .where(
      and(
        gte(events.createdAt, from),
        lt(events.createdAt, to),
        eq(events.event, "cc_voice_try_event"),
        sql`${events.metadata}->>'originalEvent' = ${OPENAI_USAGE_EVENT}`,
      ),
    );
  if (!row || Number(row.rows) === 0) return null;
  const usage: RawUsage = {
    ...ZERO_USAGE,
    openaiInputTokens: Number(row.inTok),
    openaiOutputTokens: Number(row.outTok),
    openaiCachedTokens: Number(row.cachedTok),
    otherEngineCostUsd: Number(row.otherCost),
  };
  return {
    label: CC_VOICE_TRY_FINANCE_LABEL,
    minutes: round2(Number(row.seconds) / 60),
    cost: costFromUsage(usage, rates, 0, { includeInfra: false }),
  };
}

/** The try account's own line: the same computation, scoped to it (#669). */
async function computeVoiceTryLine(args: FinanceArgs): Promise<VoiceTryFinanceLine> {
  const t = await computeFinanceStatsBase({ ...args, userId: TRY_ACCOUNT_ID });
  return { label: VOICE_TRY_FINANCE_LABEL, minutes: t.usage.inboundMinutes, cost: t.totals };
}

/**
 * The historic computation. `onBuckets` only reads the per-bucket usage it
 * already built (for the byEngine estimate remainder); it changes nothing.
 */
export async function computeFinanceStatsBase(
  args: FinanceArgs,
  onBuckets?: (buckets: ReadonlyMap<string, RawUsage>) => void,
): Promise<FinanceStatsBase> {
  const { rates, from, to, granularity } = args;
  const userId = args.userId ?? null;
  const scope: "global" | "user" = userId ? "user" : "global";

  const truncExpr = (col: AnyColumn) =>
    sql<string>`to_char(date_trunc(${granularity}, ${col}), 'YYYY-MM-DD')`;

  // The GLOBAL view never counts the vox try account (#669): its own line
  // (computeFinanceStats voiceTry). A scope ON it (userId) reads it as any account.
  const callConds = [gte(calls.createdAt, from), lt(calls.createdAt, to)];
  if (userId) callConds.push(eq(calls.userId, userId));
  else callConds.push(notTryAccount(calls.userId));
  const ccConds = [
    gte(campaignCalls.createdAt, from),
    lt(campaignCalls.createdAt, to),
  ];
  if (userId) ccConds.push(eq(campaignCalls.userId, userId));
  const waConds = [
    gte(events.createdAt, from),
    lt(events.createdAt, to),
    inArray(events.event, [...WHATSAPP_SENT_EVENTS]),
  ];
  if (userId) waConds.push(eq(events.userId, userId));
  else waConds.push(notTryAccount(events.userId));
  const usageConds = [
    gte(events.createdAt, from),
    lt(events.createdAt, to),
    eq(events.event, OPENAI_USAGE_EVENT),
  ];
  if (userId) usageConds.push(eq(events.userId, userId));
  else usageConds.push(notTryAccount(events.userId));

  // Requêtes groupées par bucket (parallèles).
  const [
    inboundRows,
    outboundRows,
    waRows,
    usageRows,
    numberRows,
    paymentRows,
    transferRows,
  ] = await Promise.all([
    db
      .select({
        period: truncExpr(calls.createdAt),
        seconds: INBOUND_SECONDS_SQL,
      })
      .from(calls)
      .where(and(...callConds))
      .groupBy(sql`1`),
    db
      .select({
        period: truncExpr(campaignCalls.createdAt),
        seconds: sql<number>`coalesce(sum(${campaignCalls.durationSeconds}),0)::int`,
      })
      .from(campaignCalls)
      .where(and(...ccConds))
      .groupBy(sql`1`),
    db
      .select({
        period: truncExpr(events.createdAt),
        count: sql<number>`count(*)::int`,
      })
      .from(events)
      .where(and(...waConds))
      .groupBy(sql`1`),
    db
      .select({
        period: truncExpr(events.createdAt),
        rows: sql<number>`count(*)::int`,
        inTok: sql<number>`coalesce(sum((${events.metadata}->>'inputTokens')::numeric) filter (where ${OPENAI_ROW}),0)::bigint`,
        outTok: sql<number>`coalesce(sum((${events.metadata}->>'outputTokens')::numeric) filter (where ${OPENAI_ROW}),0)::bigint`,
        cachedTok: sql<number>`coalesce(sum((${events.metadata}->>'cachedTokens')::numeric) filter (where ${OPENAI_ROW}),0)::bigint`,
        otherCost: sql<number>`coalesce(sum((${events.metadata}->>'costUsd')::numeric) filter (where not ${OPENAI_ROW}),0)::float8`,
        coveredSec: sql<number>`coalesce(sum((${events.metadata}->>'durationSeconds')::numeric),0)::bigint`,
      })
      .from(events)
      .where(and(...usageConds))
      .groupBy(sql`1`),
    db
      .select({
        userId: phoneNumbers.userId,
        createdAt: phoneNumbers.createdAt,
      })
      .from(phoneNumbers)
      .where(userId ? eq(phoneNumbers.userId, userId) : undefined),
    db
      .select({
        userId: paymentOrders.userId,
        amount: paymentOrders.expectedAmount,
        currency: paymentOrders.currency,
        planKey: paymentOrders.planKey,
        paidAt: paymentOrders.paidAt,
      })
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.status, "paid"),
          gte(paymentOrders.paidAt, from),
          lt(paymentOrders.paidAt, to),
          ...(userId ? [eq(paymentOrders.userId, userId)] : []),
        ),
      ),
    db
      .select({
        period: truncExpr(events.createdAt),
        count: sql<number>`count(*)::int`,
      })
      .from(events)
      .where(
        and(
          gte(events.createdAt, from),
          lt(events.createdAt, to),
          TRANSFER_OK,
          ...(userId ? [eq(events.userId, userId)] : [notTryAccount(events.userId)]),
        ),
      )
      .groupBy(sql`1`),
  ]);

  // Index par bucket.
  const map = new Map<string, RawUsage>();
  const ensure = (k: string): RawUsage => {
    let u = map.get(k);
    if (!u) {
      u = { ...ZERO_USAGE };
      map.set(k, u);
    }
    return u;
  };
  for (const r of inboundRows) ensure(r.period).inboundSeconds += Number(r.seconds);
  for (const r of outboundRows)
    ensure(r.period).outboundSeconds += Number(r.seconds);
  for (const r of waRows) ensure(r.period).whatsappMessages += Number(r.count);
  for (const r of transferRows) ensure(r.period).transfers += Number(r.count);
  for (const r of usageRows) {
    const u = ensure(r.period);
    u.openaiUsageRows += Number(r.rows);
    u.openaiInputTokens += Number(r.inTok);
    u.openaiOutputTokens += Number(r.outTok);
    u.openaiCachedTokens += Number(r.cachedTok);
    u.openaiCoveredSeconds += Number(r.coveredSec);
    u.otherEngineCostUsd += Number(r.otherCost);
  }
  onBuckets?.(map);

  const months = monthsForGranularity(granularity);
  const keys = buildBucketKeys(from, to, granularity);

  // Numéros actifs par bucket = créés avant la fin du bucket (approx :
  // les numéros relâchés sont supprimés, donc léger biais sur l'historique).
  function activeNumbersAt(bucketStart: string): number {
    const end = bucketEndDate(bucketStart, granularity);
    let n = 0;
    for (const row of numberRows) {
      if (row.createdAt && new Date(row.createdAt) < end) n++;
    }
    return n;
  }

  // Revenu par bucket.
  const revenueByBucket = new Map<string, number>();
  let revenueTotal = 0;
  for (const p of paymentRows) {
    if (!p.paidAt) continue;
    const key = periodKey(new Date(p.paidAt), granularity);
    const usd = revenueToUsd(Number(p.amount), p.currency, rates);
    revenueByBucket.set(key, (revenueByBucket.get(key) ?? 0) + usd);
    revenueTotal += usd;
  }

  const series: CostBucket[] = keys.map((k) => {
    const u = map.get(k) ?? { ...ZERO_USAGE };
    u.numbersActive = activeNumbersAt(k);
    const cost = costFromUsage(u, rates, months, { includeInfra: !userId });
    const rev = round2(revenueByBucket.get(k) ?? 0);
    return {
      period: k,
      ...cost,
      revenueUsd: rev,
      marginUsd: round2(rev - cost.total),
    };
  });

  // Totaux = somme des buckets (cohérent avec la série affichée).
  const totals: CategoryCost = {
    openai: 0,
    twilioVoice: 0,
    twilioNumbers: 0,
    whatsapp: 0,
    infra: 0,
    total: 0,
  };
  for (const b of series) {
    totals.openai += b.openai;
    totals.twilioVoice += b.twilioVoice;
    totals.twilioNumbers += b.twilioNumbers;
    totals.whatsapp += b.whatsapp;
    totals.infra += b.infra;
    totals.total += b.total;
  }
  for (const k of Object.keys(totals) as (keyof CategoryCost)[])
    totals[k] = round2(totals[k]);

  // Usage agrégé (pour les KPI).
  const usageAgg = [...map.values()].reduce(
    (acc, u) => {
      acc.inboundSeconds += u.inboundSeconds;
      acc.outboundSeconds += u.outboundSeconds;
      acc.whatsappMessages += u.whatsappMessages;
      acc.openaiInputTokens += u.openaiInputTokens;
      acc.openaiOutputTokens += u.openaiOutputTokens;
      acc.openaiUsageRows += u.openaiUsageRows;
      acc.openaiCoveredSeconds += u.openaiCoveredSeconds;
      acc.otherEngineCostUsd += u.otherEngineCostUsd;
      return acc;
    },
    { ...ZERO_USAGE },
  );
  const tokensTracked = usageAgg.openaiUsageRows > 0;
  // Estimated as long as some call time is not covered by real usage.
  const openaiEstimated =
    usageAgg.inboundSeconds + usageAgg.outboundSeconds >
    usageAgg.openaiCoveredSeconds;

  // Breakdown par tenant (scope global uniquement).
  const tenants = userId
    ? []
    : await computeTenantBreakdown({ rates, from, to });

  const byPlan = aggregateByPlan(tenants);
  const byCategory = [
    { category: "openai", amount: totals.openai },
    { category: "twilioVoice", amount: totals.twilioVoice },
    { category: "twilioNumbers", amount: totals.twilioNumbers },
    { category: "whatsapp", amount: totals.whatsapp },
    { category: "infra", amount: totals.infra },
  ];

  return {
    scope,
    currency: "USD",
    range: { from: from.toISOString(), to: to.toISOString() },
    granularity,
    estimated: openaiEstimated,
    totals,
    revenueUsd: round2(revenueTotal),
    marginUsd: round2(revenueTotal - totals.total),
    series,
    byCategory,
    byPlan,
    tenants,
    usage: {
      inboundMinutes: round2(usageAgg.inboundSeconds / 60),
      outboundMinutes: round2(usageAgg.outboundSeconds / 60),
      whatsappMessages: usageAgg.whatsappMessages,
      activeNumbers: numberRows.length,
      openaiInputTokens: usageAgg.openaiInputTokens,
      openaiOutputTokens: usageAgg.openaiOutputTokens,
      tokensTracked,
    },
  };
}

function bucketEndDate(bucketStart: string, g: Granularity): Date {
  const d = new Date(`${bucketStart}T00:00:00.000Z`);
  if (g === "day") d.setUTCDate(d.getUTCDate() + 1);
  else if (g === "month") d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d;
}

function aggregateByPlan(
  tenants: TenantCost[],
): { plan: string; amount: number }[] {
  const m = new Map<string, number>();
  for (const t of tenants) m.set(t.plan, (m.get(t.plan) ?? 0) + t.cost.total);
  return [...m.entries()].map(([plan, amount]) => ({
    plan,
    amount: round2(amount),
  }));
}

/** Coût + revenu agrégés par tenant sur toute la fenêtre (table admin). */
async function computeTenantBreakdown(args: {
  rates: CostRates;
  from: Date;
  to: Date;
}): Promise<TenantCost[]> {
  const { rates, from, to } = args;
  const months =
    (to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24 * DAYS_PER_MONTH);

  const [
    userRows,
    inboundByUser,
    outboundByUser,
    waByUser,
    usageByUser,
    numbersByUser,
    revenueByUser,
    transfersByUser,
  ] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        site: users.site,
        displayName: users.displayName,
        plan: users.subscriptionPlan,
      })
      .from(users)
      // The vox try account (#669) is not a tenant: its own line instead.
      .where(notTryAccount(users.id)),
    db
      .select({
        userId: calls.userId,
        seconds: INBOUND_SECONDS_SQL,
      })
      .from(calls)
      .where(and(gte(calls.createdAt, from), lt(calls.createdAt, to)))
      .groupBy(calls.userId),
    db
      .select({
        userId: campaignCalls.userId,
        seconds: sql<number>`coalesce(sum(${campaignCalls.durationSeconds}),0)::int`,
      })
      .from(campaignCalls)
      .where(
        and(gte(campaignCalls.createdAt, from), lt(campaignCalls.createdAt, to)),
      )
      .groupBy(campaignCalls.userId),
    db
      .select({
        userId: events.userId,
        count: sql<number>`count(*)::int`,
      })
      .from(events)
      .where(
        and(
          gte(events.createdAt, from),
          lt(events.createdAt, to),
          inArray(events.event, [...WHATSAPP_SENT_EVENTS]),
        ),
      )
      .groupBy(events.userId),
    db
      .select({
        userId: events.userId,
        rows: sql<number>`count(*)::int`,
        inTok: sql<number>`coalesce(sum((${events.metadata}->>'inputTokens')::numeric) filter (where ${OPENAI_ROW}),0)::bigint`,
        outTok: sql<number>`coalesce(sum((${events.metadata}->>'outputTokens')::numeric) filter (where ${OPENAI_ROW}),0)::bigint`,
        cachedTok: sql<number>`coalesce(sum((${events.metadata}->>'cachedTokens')::numeric) filter (where ${OPENAI_ROW}),0)::bigint`,
        otherCost: sql<number>`coalesce(sum((${events.metadata}->>'costUsd')::numeric) filter (where not ${OPENAI_ROW}),0)::float8`,
        coveredSec: sql<number>`coalesce(sum((${events.metadata}->>'durationSeconds')::numeric),0)::bigint`,
      })
      .from(events)
      .where(
        and(
          gte(events.createdAt, from),
          lt(events.createdAt, to),
          eq(events.event, OPENAI_USAGE_EVENT),
        ),
      )
      .groupBy(events.userId),
    db
      .select({
        userId: phoneNumbers.userId,
        count: sql<number>`count(*)::int`,
      })
      .from(phoneNumbers)
      .groupBy(phoneNumbers.userId),
    db
      .select({
        userId: paymentOrders.userId,
        amount: paymentOrders.expectedAmount,
        currency: paymentOrders.currency,
      })
      .from(paymentOrders)
      .where(
        and(
          eq(paymentOrders.status, "paid"),
          gte(paymentOrders.paidAt, from),
          lt(paymentOrders.paidAt, to),
        ),
      ),
    db
      .select({
        userId: events.userId,
        count: sql<number>`count(*)::int`,
      })
      .from(events)
      .where(and(gte(events.createdAt, from), lt(events.createdAt, to), TRANSFER_OK))
      .groupBy(events.userId),
  ]);

  const byUser = new Map<string, RawUsage>();
  const ensure = (id: string): RawUsage => {
    let u = byUser.get(id);
    if (!u) {
      u = { ...ZERO_USAGE };
      byUser.set(id, u);
    }
    return u;
  };
  for (const r of inboundByUser)
    if (r.userId) ensure(r.userId).inboundSeconds += Number(r.seconds);
  for (const r of outboundByUser)
    if (r.userId) ensure(r.userId).outboundSeconds += Number(r.seconds);
  for (const r of waByUser)
    if (r.userId) ensure(r.userId).whatsappMessages += Number(r.count);
  for (const r of transfersByUser)
    if (r.userId) ensure(r.userId).transfers += Number(r.count);
  for (const r of usageByUser) {
    if (!r.userId) continue;
    const u = ensure(r.userId);
    u.openaiUsageRows += Number(r.rows);
    u.openaiInputTokens += Number(r.inTok);
    u.openaiOutputTokens += Number(r.outTok);
    u.openaiCachedTokens += Number(r.cachedTok);
    u.openaiCoveredSeconds += Number(r.coveredSec);
    u.otherEngineCostUsd += Number(r.otherCost);
  }
  for (const r of numbersByUser)
    if (r.userId) ensure(r.userId).numbersActive += Number(r.count);

  const revByUser = new Map<string, number>();
  for (const r of revenueByUser) {
    if (!r.userId) continue;
    revByUser.set(
      r.userId,
      (revByUser.get(r.userId) ?? 0) + revenueToUsd(Number(r.amount), r.currency, rates),
    );
  }

  const out: TenantCost[] = [];
  for (const user of userRows) {
    const u = byUser.get(user.id) ?? { ...ZERO_USAGE };
    // Infra non attribuée par tenant (coût plateforme global).
    const cost = costFromUsage(u, rates, months, { includeInfra: false });
    const rev = round2(revByUser.get(user.id) ?? 0);
    // Skip les tenants sans aucune activité ni revenu pour garder la table lisible.
    if (cost.total === 0 && rev === 0) continue;
    out.push({
      userId: user.id,
      email: user.email,
      site: accountSite(user.site),
      displayName: user.displayName,
      plan: user.plan,
      cost,
      revenueUsd: rev,
      marginUsd: round2(rev - cost.total),
    });
  }
  out.sort((a, b) => b.cost.total - a.cost.total);
  return out;
}

// ── Per engine / model usage (E3) ───────────────────────────────────

// Fallback for a usage event without its own provider / model: the call it
// reports (calls.call_id = metadata.callId, same tenant), its stored
// realtime_provider / realtime_model. The model is taken from the call only
// when the call's engine does not contradict the event's.
export const EVENT_CALL_ID = sql`nullif(${events.metadata}->>'callId', '')`;
const CALL_MATCH = sql`c.call_id <> '' and c.call_id = ${EVENT_CALL_ID} and (${events.userId} is null or c.user_id = ${events.userId})`;
const EVENT_PROVIDER = sql`nullif(${events.metadata}->>'provider', '')`;
export const EFFECTIVE_PROVIDER = sql<string>`coalesce(${EVENT_PROVIDER}, (select c.realtime_provider from calls c where ${CALL_MATCH} order by c.created_at desc limit 1), 'unknown')`;
export const EFFECTIVE_MODEL = sql<string | null>`coalesce(nullif(${events.metadata}->>'model', ''), (select c.realtime_model from calls c where ${CALL_MATCH} and (${EVENT_PROVIDER} is null or c.realtime_provider is null or c.realtime_provider = ${EVENT_PROVIDER}) order by c.created_at desc limit 1))`;

/** Usage events of the window grouped by (cost rule, engine, model). */
async function loadEngineUsage(args: FinanceArgs): Promise<EngineUsageRow[]> {
  const conds = [
    gte(events.createdAt, args.from),
    lt(events.createdAt, args.to),
    eq(events.event, OPENAI_USAGE_EVENT),
  ];
  if (args.userId) conds.push(eq(events.userId, args.userId));
  // Global: never the vox try account (#669), as the totals (Σ byEngine == totals.openai).
  else conds.push(notTryAccount(events.userId));
  const rows = await db
    .select({
      openaiRow: sql<boolean>`${OPENAI_ROW}`,
      provider: EFFECTIVE_PROVIDER,
      model: EFFECTIVE_MODEL,
      calls: sql<number>`count(distinct coalesce(${EVENT_CALL_ID}, ${events.id}::text))::int`,
      seconds: sql<number>`coalesce(sum((${events.metadata}->>'durationSeconds')::numeric),0)::bigint`,
      inTok: sql<number>`coalesce(sum((${events.metadata}->>'inputTokens')::numeric),0)::bigint`,
      outTok: sql<number>`coalesce(sum((${events.metadata}->>'outputTokens')::numeric),0)::bigint`,
      cachedTok: sql<number>`coalesce(sum((${events.metadata}->>'cachedTokens')::numeric),0)::bigint`,
      costUsd: sql<number>`coalesce(sum((${events.metadata}->>'costUsd')::numeric),0)::float8`,
    })
    .from(events)
    .where(and(...conds))
    .groupBy(sql`1, 2, 3`);
  return rows.map((r) => ({
    openaiRow: r.openaiRow === true || String(r.openaiRow) === "true",
    provider: String(r.provider ?? "unknown"),
    model: r.model == null ? null : String(r.model),
    calls: Number(r.calls),
    seconds: Number(r.seconds),
    inputTokens: Number(r.inTok),
    outputTokens: Number(r.outTok),
    cachedTokens: Number(r.cachedTok),
    costUsd: Number(r.costUsd),
  }));
}
