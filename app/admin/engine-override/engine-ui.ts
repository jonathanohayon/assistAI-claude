// ADMIN-ONLY engine override screens (catalogue "Moteur imposé" lines and the
// tenant banner line): the pure part — labels, option rows, the language
// warning, the cost label, the PUT bodies and the 400 field mapping.
// It names engines: only app/admin imports it (pinned by
// scripts/tests/engine-override-admin-ui.test.ts), never a tenant page.
//
// Rules (VP, 22/11):
//   - an option the worker doesn't honour today is DISABLED with one line
//     (NOT_HONOURED_LINE), never selectable-and-ignored;
//   - languages come from the server's option data; UNKNOWN = NOT SUPPORTED;
//   - every cost shown is the server's `cost` field (issue #670), never a
//     figure computed here: see EngineCost / engineCostLabel below.

import type { Product, ProductEntry } from "@/lib/product-values";
import type { RealtimeProvider } from "@/lib/realtime-provider";

export const ENGINES: readonly RealtimeProvider[] = ["openai", "gemini", "xai"];

export const ENGINE_LABEL: Record<RealtimeProvider, string> = {
  openai: "OpenAI",
  gemini: "Gemini",
  xai: "Grok (xAI)",
};

// The products' names are NOT here: each is its one key DashboardNav.<entry>,
// read in French by the server page (lib/product-names.ts) and passed down as
// `names` (ProductNames).

/** The three catalogue lines; Réception writes reception AND reception_multi. */
export const CATALOGUE_LINES: ReadonlyArray<{ entry: ProductEntry; products: readonly Product[] }> = [
  { entry: "reception", products: ["reception", "reception_multi"] },
  { entry: "sales", products: ["sales"] },
  { entry: "connect", products: ["connect"] },
];

/** The languages a product is sold in (i18n/routing locales): the catalogue warning checks all of them. */
export const PRODUCT_LANGUAGES: readonly string[] = ["fr", "he", "en"];

export const NOT_HONOURED_LINE = "Pas encore pris en charge pour ce produit.";
export const NONE_LABEL = "Aucun (choix du compte)";

const LANGUAGE_NAME: Record<string, string> = { fr: "français", en: "anglais", he: "hébreu" };
export const languageName = (l: string) => LANGUAGE_NAME[l] ?? l;

// ── Server shapes ──────────────────────────────────────────────────────────

export type EngineOverride = { engine: RealtimeProvider; model: string | null };
/**
 * What an admin engine dropdown SHOWS as a per-minute cost, computed by the
 * SERVER: mirrors tamaraVlad's PerMinuteDisplay (lib/finance/rates.ts
 * perMinuteDisplay on branch feat/per-minute-estimates @ a513fdd8, not
 * merged as of 14/12), sent as `cost` by GET /api/admin/product-catalogue
 * (engineOptions[product].options[i].cost) and GET
 * /api/admin/users/[userId]/engine (products[i].cost, byLanguage[j].cost).
 * OPTIONAL: absent (main before his PR) or null → « prix inconnu ».
 */
export type EngineCost =
  | { usdPerMinute: number; source: "stored" }
  | { usdPerMinute: number; source: "code"; kind: "published" | "floor" };

export type EngineOption = {
  engine: RealtimeProvider;
  model: string | null;
  honoured: boolean;
  languages: string[];
  /** The server's displayed per-minute cost (EngineCost); absent / null = unknown. */
  cost?: EngineCost | null;
};
export type ProductEngineOptions = { honoured?: unknown; options: EngineOption[] };
/** GET /api/admin/product-catalogue (the parts these screens read). */
export type CatalogueEngineData = {
  engineOverrides: Record<Product, EngineOverride | null>;
  engineOptions: Record<Product, ProductEngineOptions>;
  /** ENGINE × LANGUAGE: accounts that fall back on language with these overrides (computed server side). */
  wouldFallBack?: number;
};

/** The admin line for wouldFallBack (null = nothing to say). */
export function wouldFallBackLine(n: number | undefined): string | null {
  if (!n) return null;
  return n === 1
    ? "1 compte passe à l'appel sur un autre moteur : son moteur ne parle pas sa langue (une alerte admin par jour)."
    : `${n} comptes passent à l'appel sur un autre moteur : leur moteur ne parle pas leur langue (une alerte admin par jour et par compte).`;
}

export type EngineSource = "client" | "product" | "default";
export type IgnoredChoice = {
  reason: "language" | "not_honoured";
  wanted: { source: string; engine: RealtimeProvider; model: string | null };
};
export type ResolvedRow = {
  language: string;
  resolved: { engine: RealtimeProvider; model: string; source: EngineSource };
  ignored?: IgnoredChoice;
  /** ENGINE × LANGUAGE: the decided engine doesn't speak the language ("applied" = resolved is the fallback). */
  languageFallback?: "applied" | "none";
  costPerMinUsd: number | null;
  /** The server's displayed per-minute cost (EngineCost); absent / null = unknown. NOT costPerMinUsd. */
  cost?: EngineCost | null;
};
export type BannerProduct =
  | ({ entry: ProductEntry; product: Product; byLanguage?: ResolvedRow[] } & ResolvedRow)
  | { entry: ProductEntry; product: Product; resolved: null; costPerMinUsd: null; language?: string };
/** GET /api/admin/users/[userId]/engine. */
export type BannerEngineData = { userId: string; salesOverride: EngineOverride | null; products: BannerProduct[] };

// ── Labels ─────────────────────────────────────────────────────────────────

export const SOURCE_LABEL: Record<EngineSource, string> = {
  client: "imposé pour ce client",
  product: "imposé pour le produit",
  default: "choix du compte",
};

export function modelLabel(model: string | null): string {
  return model ?? "modèle par défaut du moteur";
}

export function engineChoiceLabel(engine: RealtimeProvider, model: string | null): string {
  return `${ENGINE_LABEL[engine]} · ${modelLabel(model)}`;
}

// ── Per-minute cost labels (issue #670, VP 14/12) ───────────────────────
// Read ONLY from the server's `cost` (EngineCost), never from costPerMinUsd
// nor a rate computed here. Precedence:
//   stored           « 0,08 $US / min · réglé dans la grille de coûts »
//   code, published  « 0,08 $US / min »
//   code, floor      « dès ≈ 0,05 $US / min · audio seul, hors contexte » (NEVER plain)
//   absent / null / malformed → « prix inconnu » (never a number)
// The admin screens are French today; en / he are ready for when they're not.

export type AdminLocale = "fr" | "en" | "he";
export type CostLabelKind = "stored" | "published" | "floor" | "unknown";

const COST_COPY: Record<AdminLocale, Record<Exclude<CostLabelKind, "unknown">, (x: string) => string> & { unknown: string }> = {
  fr: {
    stored: (x) => `${x} / min · réglé dans la grille de coûts`,
    published: (x) => `${x} / min`,
    floor: (x) => `dès ≈ ${x} / min · audio seul, hors contexte`,
    unknown: "prix inconnu",
  },
  en: {
    stored: (x) => `${x} / min · set in the cost grid`,
    published: (x) => `${x} / min`,
    floor: (x) => `from ≈ ${x} / min · audio only, no context`,
    unknown: "price unknown",
  },
  he: {
    stored: (x) => `${x} לדקה · נקבע בטבלת העלויות`,
    published: (x) => `${x} לדקה`,
    floor: (x) => `החל מ-≈ ${x} לדקה · אודיו בלבד, ללא הקשר`,
    unknown: "מחיר לא ידוע",
  },
};

/** The kind of a server `cost`, read defensively (anything unexpected → unknown). */
export function costKind(cost: unknown): { kind: CostLabelKind; usd: number | null } {
  if (!cost || typeof cost !== "object") return { kind: "unknown", usd: null };
  const c = cost as { usdPerMinute?: unknown; source?: unknown; kind?: unknown };
  if (typeof c.usdPerMinute !== "number" || !Number.isFinite(c.usdPerMinute) || c.usdPerMinute < 0) return { kind: "unknown", usd: null };
  if (c.source === "stored") return { kind: "stored", usd: c.usdPerMinute };
  if (c.source === "code" && (c.kind === "published" || c.kind === "floor")) return { kind: c.kind, usd: c.usdPerMinute };
  return { kind: "unknown", usd: null };
}

/** USD in the admin's locale: 2 decimals (0.048 → 0,05), 3 under 0.02 so a small floor keeps its figure (0.014 → 0,014). */
export function formatUsdPerMinute(usd: number, locale: AdminLocale = "fr"): string {
  const digits = usd > 0 && usd < 0.02 ? 3 : 2;
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: digits }).format(usd);
}

/** The label of a server `cost` (see the precedence above). */
export function engineCostLabel(cost: unknown, locale: AdminLocale = "fr"): string {
  const { kind, usd } = costKind(cost);
  const copy = COST_COPY[locale];
  return kind === "unknown" || usd === null ? copy.unknown : copy[kind](formatUsdPerMinute(usd, locale));
}

/** An option's text in a dropdown: « name — its cost label ». */
export function withCostLabel(name: string, cost: unknown, locale: AdminLocale = "fr"): string {
  return `${name} — ${engineCostLabel(cost, locale)}`;
}

/**
 * The line under the engine select (VP 14/12), in three parts so « Finance »
 * can be a link (the account's /admin/users/<id>/finance; the global Finance
 * tile has no URL → plain). he: flagged for review.
 */
export const PRICES_NOTE: Record<AdminLocale, { before: string; finance: string; after: string }> = {
  fr: {
    before: "Prix du moteur seul, hors téléphonie. \"dès ≈\" = audio seul : le coût réel dépend de la longueur des consignes et se lit dans ",
    finance: "Finance",
    after: ".",
  },
  en: {
    before: "Engine price only, telephony excluded. \"from ≈\" = audio only: the real cost depends on the instructions' length and is in ",
    finance: "Finance",
    after: ".",
  },
  he: {
    before: "מחיר המנוע בלבד, ללא טלפוניה. \"החל מ-≈\" = אודיו בלבד: העלות בפועל תלויה באורך ההנחיות ומופיעה ב-",
    finance: "Finance",
    after: ".",
  },
};

// ── Option rows ────────────────────────────────────────────────────────────

const sameModel = (a: string | null, b: string | null) => (a ?? null) === (b ?? null);

export function findOption(options: readonly EngineOption[], choice: EngineOverride | null): EngineOption | null {
  if (!choice) return null;
  return options.find((o) => o.engine === choice.engine && sameModel(o.model, choice.model)) ?? null;
}

/** An engine is selectable iff at least one of its options is honoured. */
export function engineSelectable(options: readonly EngineOption[], engine: RealtimeProvider): boolean {
  return options.some((o) => o.engine === engine && o.honoured);
}

export function modelsOf(options: readonly EngineOption[], engine: RealtimeProvider): EngineOption[] {
  return options.filter((o) => o.engine === engine);
}

/** The labels of the disabled engines and models of a line (for its one "why" line). */
export function disabledChoices(options: readonly EngineOption[], engine: RealtimeProvider | null): string[] {
  const out: string[] = [];
  for (const e of ENGINES) {
    if (!options.some((o) => o.engine === e)) continue;
    if (!engineSelectable(options, e)) out.push(ENGINE_LABEL[e]);
  }
  if (engine && engineSelectable(options, engine)) {
    for (const o of modelsOf(options, engine)) if (!o.honoured) out.push(engineChoiceLabel(o.engine, o.model));
  }
  return out;
}

/** The choice after picking an engine: its first honoured option (null model first). */
export function pickEngine(options: readonly EngineOption[], engine: RealtimeProvider | ""): EngineOverride | null {
  if (engine === "") return null;
  const o = modelsOf(options, engine).find((x) => x.honoured);
  return o ? { engine: o.engine, model: o.model } : null;
}

/** The choice after picking a model (only an honoured one is accepted). */
export function pickModel(options: readonly EngineOption[], engine: RealtimeProvider, model: string | null): EngineOverride | null {
  const o = findOption(options, { engine, model });
  return o && o.honoured ? { engine, model } : null;
}

// ── Language warning ───────────────────────────────────────────────────────

/**
 * The languages (of `needed`) the chosen option does NOT speak. Unknown =
 * not supported: an option absent from the server's data speaks nothing.
 */
export function missingLanguages(options: readonly EngineOption[], choice: EngineOverride | null, needed: readonly string[]): string[] {
  if (!choice) return [];
  const spoken = new Set(findOption(options, choice)?.languages ?? []);
  return [...new Set(needed)].filter((l) => !spoken.has(l));
}

export function languageWarning(missing: readonly string[], scope: "product" | "account"): string | null {
  if (!missing.length) return null;
  const names = missing.map(languageName).join(", ");
  return scope === "product"
    ? `Ce moteur ne parle pas : ${names} (langue inconnue = non prise en charge). Pour les comptes dans cette langue, le moteur imposé sera ignoré et une alerte admin sera levée.`
    : `Ce moteur ne parle pas : ${names} (langue inconnue = non prise en charge). Pour ce compte, le moteur imposé sera ignoré et une alerte admin sera levée.`;
}

/** The server's own `ignored` flag, in plain French. */
export function ignoredLine(ig: IgnoredChoice | undefined, language: string, languageFallback?: "applied" | "none"): string | null {
  if (!ig) return null;
  const what = engineChoiceLabel(ig.wanted.engine, ig.wanted.model);
  if (languageFallback === "applied") {
    return `Le moteur ${what} ne parle pas ${languageName(language)} : les appels passent sur le moteur ci-dessus (ordre fixe OpenAI, Gemini, Grok). Une alerte admin par jour.`;
  }
  if (languageFallback === "none") {
    return `Le moteur ${what} ne parle pas ${languageName(language)} et aucun moteur ne la parle : l'appel garde ce moteur. Une alerte admin par jour.`;
  }
  return ig.reason === "language"
    ? `Moteur imposé ignoré (${what}) : il ne parle pas ${languageName(language)}. Une alerte admin est levée à l'appel.`
    : `Moteur imposé ignoré (${what}) : ${NOT_HONOURED_LINE}`;
}

// ── PUT bodies ─────────────────────────────────────────────────────────────

const sameChoice = (a: EngineOverride | null, b: EngineOverride | null) =>
  a === null || b === null ? a === b : a.engine === b.engine && sameModel(a.model, b.model);

/**
 * PUT /api/admin/users/[id]/engine body: unchanged → {} (salesOverride
 * omitted = unchanged); else the object (set) or null (clear).
 */
export function salesPutBody(stored: EngineOverride | null, chosen: EngineOverride | null): { salesOverride?: EngineOverride | null } {
  if (sameChoice(stored, chosen)) return {};
  return { salesOverride: chosen ? { engine: chosen.engine, model: chosen.model } : null };
}

/**
 * PUT /api/admin/product-catalogue body: only the products whose override
 * changed (omitted = kept), each `{ engineOverride: obj | null }`; no price
 * field is ever sent.
 */
export function cataloguePutBody(
  stored: Record<Product, EngineOverride | null>,
  chosen: Partial<Record<ProductEntry, EngineOverride | null>>,
): { catalogue: Partial<Record<Product, { engineOverride: EngineOverride | null }>> } {
  const catalogue: Partial<Record<Product, { engineOverride: EngineOverride | null }>> = {};
  for (const line of CATALOGUE_LINES) {
    if (!(line.entry in chosen)) continue;
    const c = chosen[line.entry] ?? null;
    for (const p of line.products) {
      if (sameChoice(stored[p] ?? null, c)) continue;
      catalogue[p] = { engineOverride: c ? { engine: c.engine, model: c.model } : null };
    }
  }
  return { catalogue };
}

// ── 400 field errors ───────────────────────────────────────────────────────

export type FieldSlot = "engine" | "model" | "line";

/** Banner: `salesOverride.engine|model` → that select; `salesOverride` / anything else → the line. */
export function salesFieldErrors(fields: readonly string[]): Partial<Record<FieldSlot, string>> {
  const out: Partial<Record<FieldSlot, string>> = {};
  for (const f of fields) {
    if (f === "salesOverride.engine") out.engine = "Moteur refusé par le serveur.";
    else if (f === "salesOverride.model") out.model = "Modèle refusé par le serveur.";
    else out.line = `Valeur refusée par le serveur (${f}).`;
  }
  return out;
}

/** Catalogue: `catalogue.<product>.engineOverride[.engine|.model]` → that line's select; others → the form. */
export function catalogueFieldErrors(fields: readonly string[]): {
  byEntry: Partial<Record<ProductEntry, Partial<Record<FieldSlot, string>>>>;
  other: string[];
} {
  const byEntry: Partial<Record<ProductEntry, Partial<Record<FieldSlot, string>>>> = {};
  const other: string[] = [];
  for (const f of fields) {
    const m = /^catalogue\.([a-z_]+)\.engineOverride(?:\.(engine|model))?$/.exec(f);
    const line = m ? CATALOGUE_LINES.find((l) => (l.products as readonly string[]).includes(m[1]!)) : undefined;
    if (!m || !line) {
      other.push(f);
      continue;
    }
    const slot: FieldSlot = (m[2] as FieldSlot | undefined) ?? "line";
    const msg = slot === "engine" ? "Moteur refusé par le serveur." : slot === "model" ? "Modèle refusé par le serveur." : "Valeur refusée par le serveur.";
    byEntry[line.entry] = { ...byEntry[line.entry], [slot]: msg };
  }
  return { byEntry, other };
}

// ── Save helpers (fetch injected: tests drive them with a fake) ─────────────

export type SaveResult =
  | { ok: true; json: unknown }
  | { ok: false; kind: "fields"; fields: string[] }
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "error"; message: string };

export async function putJson(fetchFn: typeof fetch, url: string, body: unknown): Promise<SaveResult> {
  let res: Response;
  try {
    res = await fetchFn(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, kind: "error", message: "Le serveur ne répond pas." };
  }
  const json = (await res.json().catch(() => null)) as { error?: string; fields?: unknown } | null;
  if (res.ok) return { ok: true, json };
  if (res.status === 404) return { ok: false, kind: "not_found" };
  if (res.status === 400 && Array.isArray(json?.fields)) return { ok: false, kind: "fields", fields: json.fields.filter((x): x is string => typeof x === "string") };
  return { ok: false, kind: "error", message: `Erreur ${res.status}${json?.error ? ` (${json.error})` : ""}.` };
}

export const NOT_FOUND_LINE = "Compte introuvable : il a peut-être été supprimé.";
