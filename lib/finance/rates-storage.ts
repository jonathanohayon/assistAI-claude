// Persistance server-only de la rate card (app_settings.cost_rates). Séparé
// de lib/finance/rates.ts pour ne pas pull lib/db dans le bundle client (le
// form admin importe les types depuis rates.ts). Même pattern que
// lib/plan-pricing-storage.ts.

import {
  DEFAULT_COST_RATES,
  normalizeCostRates,
  parsePerMinuteUsd,
  type CostRates,
  type PerMinuteUsd,
} from "@/lib/finance/rates";
import { SETTING_KEYS, getJsonSetting, getSetting, setSetting } from "@/lib/settings";

export async function getCostRates(): Promise<CostRates> {
  // getJsonSetting gère absent/corrompu → copie de DEFAULT_COST_RATES.
  return getJsonSetting(SETTING_KEYS.COST_RATES, DEFAULT_COST_RATES, normalizeCostRates);
}

export async function setCostRates(rates: unknown): Promise<void> {
  await setSetting(
    SETTING_KEYS.COST_RATES,
    JSON.stringify(normalizeCostRates(rates)),
  );
}

/**
 * The rate card's perMinuteUsd AS STORED (for the admin display's « stored »
 * source), or null when the row has none / it fails the strict parse. Never
 * the defaults normalizeCostRates fills in. Read-only.
 */
export async function getStoredPerMinuteUsd(): Promise<PerMinuteUsd | null> {
  const raw = await getSetting(SETTING_KEYS.COST_RATES);
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as { perMinuteUsd?: unknown } | null;
    return obj && typeof obj === "object" ? parsePerMinuteUsd(obj.perMinuteUsd) : null;
  } catch {
    return null;
  }
}
