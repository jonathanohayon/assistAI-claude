// Products, server side: the admin-editable catalogue (app_settings
// "product_catalogue_v1", defaults = DEFAULT_PRODUCT_CATALOGUE) and the
// account's entitled products. SERVER-ONLY (lib/db). Client code imports
// lib/product-values.ts, lib/product-entitlement.ts or
// lib/product-catalogue.ts instead.
//
// No behaviour change yet: no account has users.products set (sign-up does
// not write it before P3), so every existing read (PLANS, minutesIncluded,
// OVERAGE_RATE_ILS_PER_MIN, billing-stats) stays the source of truth.
// Per-product usage and overage (minutesFor / overageFor) are read in P2.

import { eq } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { accountProductTrials, users } from "@/lib/db/schema";
import {
  catalogueMinutes,
  catalogueOverage,
  defaultProductCatalogue,
  parseProductCatalogue,
  type CatalogueCurrency,
  type ProductCatalogue,
} from "@/lib/product-catalogue";
import { noEngineOverrides, type EngineOverrides } from "@/lib/engine-override";
import { parseCatalogueRow, serializeCatalogueRow, type CatalogueRow } from "@/lib/product-catalogue-row";
import { defaultConnectorLimits, type ConnectorLimits } from "@/lib/connectors/limits";
import { defaultConnectorExtraMonthly, type ConnectorExtraMonthly } from "@/lib/connectors/price";
import { entitledProducts, type Entitlement } from "@/lib/product-entitlement";
import { TRIAL_CAPS_ENFORCED } from "@/lib/product-trial-caps";
import { TRIAL_PRODUCT_OF_ENTRY, trialStartDecision, type TrialStartAccount } from "@/lib/product-trial-decision";
import { activeTrialProducts, trialStates, type ProductTrialRow, type TrialState } from "@/lib/product-trials";
import { loadNotifyRequested } from "@/lib/product-notify";
import { PRODUCT_ENTRIES, type Product, type ProductEntry } from "@/lib/product-values";
import { SETTING_KEYS, getSetting, setSetting } from "@/lib/settings";

export type StoredCatalogue = {
  catalogue: ProductCatalogue;
  /** E2 (additive): the per-product engine overrides; none when absent / invalid. */
  engineOverrides: EngineOverrides;
  /** B1 (additive): the stored connector limits; undefined = not stored (defaults apply). */
  connectorLimits?: ConnectorLimits;
  /** C1b (additive): the stored extra-connector price; undefined = not stored (defaults apply). */
  connectorExtraMonthly?: ConnectorExtraMonthly;
  source: "stored" | "default" | "invalid";
};

/**
 * The catalogue from the raw app_settings value: absent → defaults; a row
 * that is not JSON or fails the strict parse → defaults, flagged "invalid"
 * (the caller alerts). The row may carry engine overrides (E2,
 * lib/product-catalogue-row.ts); an invalid row has none. Pure.
 */
export function catalogueFromStored(raw: string | null): StoredCatalogue {
  const fallback = (source: "default" | "invalid"): StoredCatalogue => ({
    catalogue: defaultProductCatalogue(),
    engineOverrides: noEngineOverrides(),
    source,
  });
  if (raw == null) return fallback("default");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback("invalid");
  }
  const row = parseCatalogueRow(parsed);
  return row ? { ...row, source: "stored" } : fallback("invalid");
}

export type CatalogueDeps = {
  read: (key: string) => Promise<string | null>;
  onInvalid: () => void;
};

const defaultCatalogueDeps: CatalogueDeps = {
  read: getSetting,
  onInvalid: () => {
    console.warn(`[products] app_settings.${SETTING_KEYS.PRODUCT_CATALOGUE} is invalid; serving the default catalogue`);
    // Never throws (alertAdmins catches); deduplicated to one alert a day.
    void alertAdmins({
      key: "product_catalogue_invalid",
      subject: "Product catalogue row is invalid",
      body: `app_settings.${SETTING_KEYS.PRODUCT_CATALOGUE} failed the strict parse; the default catalogue is served until it is fixed from /admin.`,
      dedupMs: 24 * 60 * 60 * 1000,
      severity: "warning",
    });
  },
};

/** The whole row in force: prices + engine overrides (stored, else the defaults / none). */
export async function getCatalogueRow(deps: CatalogueDeps = defaultCatalogueDeps): Promise<CatalogueRow> {
  const r = catalogueFromStored(await deps.read(SETTING_KEYS.PRODUCT_CATALOGUE));
  if (r.source === "invalid") deps.onInvalid();
  return {
    catalogue: r.catalogue,
    engineOverrides: r.engineOverrides,
    ...(r.connectorLimits ? { connectorLimits: r.connectorLimits } : {}),
    ...(r.connectorExtraMonthly ? { connectorExtraMonthly: r.connectorExtraMonthly } : {}),
  };
}

/**
 * The extra-connector price in force (C1b): the stored one, else the
 * defaults (19 EUR / 79 ILS), also when the row is absent or invalid.
 */
export async function getConnectorExtraMonthly(deps: CatalogueDeps = defaultCatalogueDeps): Promise<ConnectorExtraMonthly> {
  return (await getCatalogueRow(deps)).connectorExtraMonthly ?? defaultConnectorExtraMonthly();
}

/**
 * The connector limits in force (B1): the stored ones, else the defaults
 * (also when the row is absent or invalid). Never above HARD_MAX_CONNECTORS:
 * the row parser refuses more.
 */
export async function getConnectorLimits(deps: CatalogueDeps = defaultCatalogueDeps): Promise<ConnectorLimits> {
  return (await getCatalogueRow(deps)).connectorLimits ?? defaultConnectorLimits();
}

/** The catalogue in force (stored, else the defaults). Prices only. */
export async function getProductCatalogue(deps: CatalogueDeps = defaultCatalogueDeps): Promise<ProductCatalogue> {
  return (await getCatalogueRow(deps)).catalogue;
}

/** The engine overrides in force (E2). None when the row is absent or invalid. */
export async function getEngineOverrides(deps: CatalogueDeps = defaultCatalogueDeps): Promise<EngineOverrides> {
  return (await getCatalogueRow(deps)).engineOverrides;
}

/** The same overrides, read by the transaction that then saves with them. */
export function engineOverridesOn(on: Pick<typeof db, "select">): Promise<EngineOverrides> {
  return getEngineOverrides({ ...defaultCatalogueDeps, read: (key) => getSetting(key, on) });
}

/**
 * Writes a catalogue that already passed the strict parse, with its engine
 * overrides. `overrides` omitted = the STORED overrides are kept (a price-only
 * caller never wipes them). No override → the pre-E2 bytes.
 * B1: `connectorLimits` omitted = the STORED limits are kept (none stored →
 * none written, the pre-B1 bytes).
 * C1b: `connectorExtraMonthly` omitted = the STORED price is kept, likewise.
 */
export async function setProductCatalogue(
  cat: ProductCatalogue,
  overrides?: EngineOverrides,
  connectorLimits?: ConnectorLimits,
  connectorExtraMonthly?: ConnectorExtraMonthly,
): Promise<void> {
  if (!parseProductCatalogue(cat)) throw new Error("refusing to store an invalid product catalogue");
  const needStored = overrides === undefined || connectorLimits === undefined || connectorExtraMonthly === undefined;
  const stored = needStored ? catalogueFromStored(await getSetting(SETTING_KEYS.PRODUCT_CATALOGUE)) : null;
  const o = overrides ?? stored!.engineOverrides;
  const l = connectorLimits ?? stored!.connectorLimits;
  const e = connectorExtraMonthly ?? stored!.connectorExtraMonthly;
  const text = serializeCatalogueRow(cat, o, l, e);
  if (!parseCatalogueRow(JSON.parse(text))) throw new Error("refusing to store an invalid product catalogue row");
  await setSetting(SETTING_KEYS.PRODUCT_CATALOGUE, text);
}

/** Included monthly minutes of a product in a currency. */
export async function minutesFor(product: Product, currency: CatalogueCurrency): Promise<number> {
  return catalogueMinutes(await getProductCatalogue(), product, currency);
}

/** Overage per minute of a product in a currency. */
export async function overageFor(product: Product, currency: CatalogueCurrency): Promise<number> {
  return catalogueOverage(await getProductCatalogue(), product, currency);
}

/** The three users columns entitlement needs, and nothing else. */
export const ACCOUNT_PRODUCTS_PICK = {
  subscriptionPlan: users.subscriptionPlan,
  subscriptionStatus: users.subscriptionStatus,
  products: users.products,
} as const;

/** The account's per-product trial rows (any userId). `r`: the pool, or a transaction (the connector create reads them under its lock). */
export async function loadProductTrials(userId: string, r: Pick<typeof db, "select"> = db): Promise<ProductTrialRow[]> {
  return r
    .select({
      product: accountProductTrials.product,
      startedAt: accountProductTrials.startedAt,
      endsAt: accountProductTrials.endsAt,
      minutesIncluded: accountProductTrials.minutesIncluded,
    })
    .from(accountProductTrials)
    .where(eq(accountProductTrials.userId, userId));
}

/**
 * The entitlement of an account row (the ACCOUNT_PRODUCTS_PICK columns) and
 * its per-product trial rows: an ACTIVE trial at `now` adds its product.
 * What accountProducts returns, and what the connector create asks
 * (lib/connectors/write.ts) on the row it locked.
 */
export function entitlementOf(
  u: { subscriptionPlan: string | null; subscriptionStatus: string | null; products: unknown },
  trialRows: ProductTrialRow[],
  now: Date,
): Entitlement {
  return entitledProducts({ ...u, activeTrials: activeTrialProducts(trialRows, now) });
}

/**
 * Per entry, the trial state plus, ADDITIVELY, `startable`: the trial POST
 * (POST /api/dashboard/products/trial with TRIAL_PRODUCT_OF_ENTRY[entry])
 * would return 201 now. Same decision as the POST (trialStartDecision).
 */
export type AccountTrialState = TrialState & { startable: boolean };
export type AccountTrialStates = Record<ProductEntry, AccountTrialState>;

/**
 * The entitlement plus, ADDITIVELY, each entry's per-product trial state (P3)
 * and the entries the account asked to be notified about ("Prévenez-moi",
 * PRODUCT_ENTRIES order).
 */
export type AccountProducts = Entitlement & { trials: AccountTrialStates; notifyRequested: ProductEntry[] };

type Env = Record<string, string | undefined>;

function withStartable(rows: ProductTrialRow[], account: TrialStartAccount | null, now: Date, env: Env): AccountTrialStates {
  const states = trialStates(rows, now);
  const out = {} as AccountTrialStates;
  for (const e of PRODUCT_ENTRIES) {
    out[e] = { ...states[e], startable: trialStartDecision(TRIAL_PRODUCT_OF_ENTRY[e], account, env, TRIAL_CAPS_ENFORCED).ok };
  }
  return out;
}

/**
 * The products an account is entitled to. Loads ONLY the explicit pick
 * above (plus its trial rows), for any userId (so the admin ?asUserId=
 * target works). An ACTIVE per-product trial makes its entry entitled for
 * the trial's duration (entitledProducts activeTrials). An unknown account
 * is entitled to nothing (base null), every trial "available" and not
 * startable, no notify request. `opts.env` defaults to process.env, as the
 * trial POST reads it; the caps are always TRIAL_CAPS_ENFORCED, as in the POST.
 * `opts.on`: the pool (default), or the transaction that then saves with them.
 */
export async function accountProducts(
  userId: string,
  now: Date = new Date(),
  opts: { env?: Env; on?: Pick<typeof db, "select"> } = {},
): Promise<AccountProducts> {
  const env = opts.env ?? process.env;
  const on = opts.on ?? db;
  const [row] = await on.select({ ...ACCOUNT_PRODUCTS_PICK, site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row) return { base: null, addons: [], entries: [], source: "grandfathered", trials: withStartable([], null, now, env), notifyRequested: [] };
  // The site only decides `startable` (one product family per site, the
  // trial POST's wrong_site); the entitlement reads the three columns only.
  const { site, ...u } = row;
  const [rows, notifyRequested] = await Promise.all([loadProductTrials(userId, on), loadNotifyRequested(userId, on)]);
  return {
    ...entitlementOf(u, rows, now),
    trials: withStartable(rows, { ...u, site, trialledProducts: rows.map((r) => r.product) }, now, env),
    notifyRequested,
  };
}
