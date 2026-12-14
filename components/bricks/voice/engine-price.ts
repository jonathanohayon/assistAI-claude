// ADMIN-ONLY engine picker prices (issue #670): the LABEL of a per-minute
// cost the server computed from lib/finance/rates.ts (GET
// /api/admin/engine-prices). This file holds no figure and never imports the
// rates (a type import only, erased): it formats what it is given.
//   normal      « 0,08 $US / min »
//   token       « ≈ 0,30 $US / min »            (billed per token: our estimate)
//   placeholder « ≈ 0,30 $US / min · estimation » (a placeholder rate)
//   unknown     « prix inconnu »                (never a guessed number)
// Currency format: the admin Finance box's (lib/finance/usd-format.ts), in
// the viewer's locale.

import type { EnginePrice } from "@/lib/finance/rates";
import { USD_PRECISE_FORMAT } from "@/lib/finance/usd-format";

export type { EnginePrice };
export type EnginePrices = Partial<Record<string, EnginePrice>>;

/** The AdminEngine translator, narrowed to what this file calls. */
export type PriceT = (key: string, values?: Record<string, string>) => string;

const PRICE_KEY = { normal: "priceNormal", token: "priceToken", placeholder: "pricePlaceholder" } as const;

/** The price label of one option; null = no price row for it (none sent). */
export function enginePriceLabel(p: EnginePrice | undefined, locale: string, t: PriceT): string | null {
  if (!p) return null;
  if (p.kind === "unknown" || p.usdPerMin === null || !Number.isFinite(p.usdPerMin)) return t("priceUnknown");
  const price = new Intl.NumberFormat(locale, USD_PRECISE_FORMAT).format(p.usdPerMin);
  return t(PRICE_KEY[p.kind], { price });
}

/** An option's text in the select: its name, then its price when the server sent one. */
export function optionWithPrice(name: string, p: EnginePrice | undefined, locale: string, t: PriceT): string {
  const price = enginePriceLabel(p, locale, t);
  return price ? t("optionWithPrice", { name, price }) : name;
}

/** GET /api/admin/engine-prices → the prices, or {} (no price shown) on any failure. */
export async function fetchEnginePrices(fetchFn: typeof fetch = fetch): Promise<EnginePrices> {
  try {
    const res = await fetchFn("/api/admin/engine-prices");
    if (!res.ok) return {};
    const body = (await res.json()) as { prices?: unknown };
    return body && typeof body.prices === "object" && body.prices !== null ? (body.prices as EnginePrices) : {};
  } catch {
    return {};
  }
}
