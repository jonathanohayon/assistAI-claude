// V9: the billing view of a vox account. Pure: it derives what the page shows
// from what the server read (the account row, the trial gate's own count, the
// connectors page, the catalogue row, the paid orders). It holds no amount of
// its own: every price comes from components/vox/pricing.ts (the catalogue
// row in force), every invoice amount from a paid order the server stored.
//
// Read-only while online payment is closed: nothing here leads to a payment.
import { TRIAL_SECONDS_LIMIT, siteTrialTerms, trialExhaustionCause } from "@/lib/trial";

import type { VoxAgent } from "./agents";
import type { VoxLocale } from "./locales";
import type { VoxPricing } from "./pricing";

/** The account row as the server stores it (users), ISO dates. */
export type VoxBillingAccount = {
  subscriptionStatus: string;
  trialEndsAt: string | null;
  paidUntil: string | null;
  role: string | null;
};

/** A paid order the server stored (payment_orders, status "paid"). */
export type VoxInvoice = {
  id: string;
  paidAt: string | null;
  createdAt: string;
  amount: number;
  currency: string;
  period: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the page says about the subscription:
 *   trial      → days and call minutes left (lib/trial.ts: the account trial's
 *                end and the gate's TRIAL_SECONDS_LIMIT over the gate's count);
 *   trial_over → the trial refuses calls now (lib/trial.ts trialExhaustionCause);
 *   active     → active, until paidUntil when the server has it;
 *   expired    → the server's "expired";
 *   check      → any other value: the neutral "À vérifier", never a guess.
 */
export type VoxPlanState =
  | { kind: "trial"; daysLeft: number; minutesLeft: number; endsAt: string | null }
  | { kind: "trial_over" }
  | { kind: "active"; until: string | null }
  | { kind: "expired" }
  | { kind: "check" };

export function voxPlanState(account: VoxBillingAccount, trialSecondsUsed: number, now: Date): VoxPlanState {
  const s = account.subscriptionStatus;
  if (s === "trialing" || s === "trial_paused") {
    const endsAt = account.trialEndsAt ? new Date(account.trialEndsAt) : null;
    const cause = trialExhaustionCause({ subscriptionStatus: s, trialEndsAt: endsAt, trialSecondsUsed, role: account.role, now });
    if (cause) return { kind: "trial_over" };
    const daysLeft = endsAt ? Math.max(0, Math.ceil((endsAt.getTime() - now.getTime()) / DAY_MS)) : siteTrialTerms("vox").days;
    const minutesLeft = Math.max(0, Math.floor((TRIAL_SECONDS_LIMIT - Math.max(0, trialSecondsUsed)) / 60));
    return { kind: "trial", daysLeft, minutesLeft, endsAt: account.trialEndsAt };
  }
  if (s === "active") return { kind: "active", until: account.paidUntil };
  if (s === "expired") return { kind: "expired" };
  return { kind: "check" };
}

export type VoxAgentPriceRow = { id: string; agent: VoxAgent; included: boolean; monthly: number };

export type VoxAgentPrices = {
  rows: VoxAgentPriceRow[];
  /** base + (n − 1) × extra over the account's agents; null with no agent. */
  total: number | null;
};

/** Each agent's monthly price: the first included, the others at the extra price. */
export function voxAgentPrices(agents: readonly VoxAgent[], pricing: VoxPricing): VoxAgentPrices {
  const rows = agents.map((agent, i) => {
    const included = i < pricing.included;
    return { id: agent.id, agent, included, monthly: included ? 0 : pricing.extra };
  });
  const extras = Math.max(0, agents.length - pricing.included);
  return { rows, total: agents.length ? round2(pricing.base + extras * pricing.extra) : null };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const NUMBER_LOCALE: Record<VoxLocale, string> = { fr: "fr-FR", en: "en-IE" };

/** An invoice amount in its own stored currency (an order may be in ILS). */
export function formatInvoiceAmount(amount: number, currency: string, locale: VoxLocale): string {
  const whole = Number.isInteger(amount);
  try {
    return new Intl.NumberFormat(NUMBER_LOCALE[locale], {
      style: "currency",
      currency,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

/** A calendar date (no time) in Paris time. */
export function voxDay(iso: string, locale: VoxLocale): string {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { dateStyle: "long", timeZone: "Europe/Paris" }).format(new Date(iso));
}
