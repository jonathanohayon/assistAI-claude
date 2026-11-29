// The ONE price source of the vox pages (V2). Pure and client-safe: it only
// derives the view from the catalogue row in force; it holds no amount of its
// own (a test fails if a vox file or the vox copy types a price).
//
// Where the numbers come from (all admin-editable, defaults in code):
//   - the subscription: the "connect" product of the product catalogue
//     (lib/product-catalogue.ts DEFAULT_PRODUCT_CATALOGUE.connect, monthly
//     price as the BASE, included minutes, price of a minute beyond them);
//   - each agent beyond the first: the extra-connector price
//     (lib/connectors/price.ts, connectorExtraMonthly);
//   - how many agents an account may have: the paid connector limit
//     (lib/connectors/limits.ts, connectorLimits.paid).
// The first agent is included in the product (lib/connectors/price.ts
// nextConnectorPrice: "paid with 0 connectors → the first one is included").
// fr and en are both shown in EUR.
import { defaultConnectorLimits, type ConnectorLimits } from "@/lib/connectors/limits";
import { defaultConnectorExtraMonthly, type ConnectorExtraMonthly } from "@/lib/connectors/price";
import type { ProductCatalogue } from "@/lib/product-catalogue";

import type { VoxLocale } from "./locales";

export const VOX_PRODUCT = "connect" as const;
export const VOX_CURRENCY = "EUR" as const;
/** Agents included in the subscription (the first connector is included). */
export const VOX_INCLUDED_AGENTS = 1;

/** The part of the catalogue row the vox pages read (lib/product-catalogue-row.ts CatalogueRow). */
export type VoxPricingRow = {
  catalogue: ProductCatalogue;
  connectorLimits?: ConnectorLimits;
  connectorExtraMonthly?: ConnectorExtraMonthly;
};

export type VoxLadderRow = { agents: number; extras: number; total: number };

export type VoxPricing = {
  currency: typeof VOX_CURRENCY;
  /** Monthly price of the subscription, first agent and its number included. */
  base: number;
  /** Monthly price of each agent beyond the first, its number included. */
  extra: number;
  /** Call minutes included per month. */
  minutes: number;
  /** Price of a minute beyond the included ones. */
  overagePerMin: number;
  /** Agents an account may have. */
  maxAgents: number;
  included: number;
  /** 1 … maxAgents agents: base + (n − 1) × extra. */
  ladder: VoxLadderRow[];
};

/** The vox price view from the row in force. null row (load failed) → null: the page shows its placeholder. */
export function voxPricing(row: VoxPricingRow | null): VoxPricing | null {
  if (!row) return null;
  const p = row.catalogue[VOX_PRODUCT][VOX_CURRENCY];
  const extra = (row.connectorExtraMonthly ?? defaultConnectorExtraMonthly())[VOX_CURRENCY];
  const maxAgents = Math.max(VOX_INCLUDED_AGENTS, (row.connectorLimits ?? defaultConnectorLimits()).paid);
  const ladder: VoxLadderRow[] = [];
  for (let agents = 1; agents <= maxAgents; agents++) {
    const extras = Math.max(0, agents - VOX_INCLUDED_AGENTS);
    ladder.push({ agents, extras, total: round2(p.monthly + extras * extra) });
  }
  return {
    currency: VOX_CURRENCY,
    base: p.monthly,
    extra,
    minutes: p.minutes,
    overagePerMin: p.overagePerMin,
    maxAgents,
    included: VOX_INCLUDED_AGENTS,
    ladder,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const NUMBER_LOCALE: Record<VoxLocale, string> = { fr: "fr-FR", en: "en-IE" };

/** A price in EUR: whole amounts without decimals, others with two. */
export function formatVoxMoney(amount: number, locale: VoxLocale): string {
  const whole = Number.isInteger(amount);
  return new Intl.NumberFormat(NUMBER_LOCALE[locale], {
    style: "currency",
    currency: VOX_CURRENCY,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(amount);
}

/** A plain amount (no currency sign), for the ladder's arithmetic column. */
export function formatVoxAmount(amount: number, locale: VoxLocale): string {
  const whole = Number.isInteger(amount);
  return new Intl.NumberFormat(NUMBER_LOCALE[locale], {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(amount);
}
