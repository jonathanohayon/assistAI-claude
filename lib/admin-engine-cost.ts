// ADMIN-ONLY per-minute cost labels (issue #670), ONE formatter for the two
// admin engine dropdowns: app/admin/engine-override/EngineChoiceRow.tsx
// (catalogue + tenant banner) and the « Moteur vocal » select
// (components/bricks/voice/VoiceAdminFields.tsx, loaded with next/dynamic
// for admins only). No figure and no rate card here: it only labels the
// server's `cost` field. Customer pages never load it except through that
// admin-only chunk (scripts/tests/engine-prices-client-graph.test.ts).

/**
 * What an admin engine dropdown SHOWS as a per-minute cost, computed by the
 * SERVER: mirrors tamaraVlad's PerMinuteDisplay (lib/finance/rates.ts
 * perMinuteDisplay, #680, branch feat/per-minute-estimates @ 40d5d019, not
 * merged as of 14/12), sent as `cost` by the ADMIN endpoints only: GET
 * /api/admin/product-catalogue (engineOptions[product].options[i].cost, also
 * read by the reception « Moteur vocal » select) and GET
 * /api/admin/users/[userId]/engine (products[i].cost, byLanguage[j].cost).
 * Prices show on three admin places only (the reception select,
 * EngineChoiceRow, the banner); the vox select is price-free.
 * Key ABSENT (main before his PR, or a non-admin response) → nothing; null →
 * « prix inconnu ».
 * A "stored" row may still carry the kind of the figure it overrides: the
 * label ignores it (stored always wins).
 */
export type EngineCost =
  | { usdPerMinute: number; source: "stored"; kind?: "published" | "floor" }
  | { usdPerMinute: number; source: "measured"; calls: number; minutes: number; windowDays: number }
  | { usdPerMinute: number; source: "code"; kind: "published" | "floor" };

// ── Per-minute cost labels (issue #670, VP 14/12) ───────────────────────
// Read ONLY from the server's `cost` (EngineCost), never from costPerMinUsd
// nor a rate computed here. Precedence (VP 14/12: STORED ALWAYS WINS):
//   stored           « 0,08 $US / min · réglé dans la grille de coûts » (even a floor-kind row)
//   measured (#675)  « ≈ 0,06 $US / min · mesuré sur vos appels (30 j) · aux tarifs publics »
//                    (the days from the payload's windowDays; the calls / minutes in measuredDetail)
//   code, published  « 0,08 $US / min »
//   code, floor      « dès ≈ 0,05 $US / min · audio seul, hors contexte » (never plain)
//   null / malformed → « prix inconnu » (never a number); ABSENT → nothing (below)
// The admin screens are French today; en / he are ready for when they're not.

export type AdminLocale = "fr" | "en" | "he";
export type CostLabelKind = "stored" | "measured" | "published" | "floor" | "unknown";

/**
 * The label's length (VP 14/12, the reception « Moteur vocal » select only):
 *   full     every other caller (EngineChoiceRow, the banner): the wording above;
 *   short    the reception select's OPTIONS: no « audio seul, hors contexte » (the line
 *            under the select explains "dès ≈"), no stored suffix;
 *   compact  the reception select's list under it: short, but a stored row keeps
 *            « · réglé dans la grille de coûts ».
 */
export type CostLabelStyle = "full" | "short" | "compact";

const SHORT_COPY: Record<AdminLocale, Record<Exclude<CostLabelKind, "unknown">, (x: string) => string>> = {
  fr: { stored: (x) => `${x} / min`, measured: (x) => `≈ ${x} / min`, published: (x) => `${x} / min`, floor: (x) => `dès ≈ ${x} / min` },
  en: { stored: (x) => `${x} / min`, measured: (x) => `≈ ${x} / min`, published: (x) => `${x} / min`, floor: (x) => `from ≈ ${x} / min` },
  he: { stored: (x) => `${x} לדקה`, measured: (x) => `≈ ${x} לדקה`, published: (x) => `${x} לדקה`, floor: (x) => `החל מ-≈ ${x} לדקה` },
};

/** The measured label in the compact list (#691, VP 15/12): the price + « mesuré »; its sample on the row (measuredDetail). */
const COMPACT_MEASURED: Record<AdminLocale, (x: string) => string> = {
  fr: (x) => `≈ ${x} / min · mesuré`,
  en: (x) => `≈ ${x} / min · measured`,
  he: (x) => `≈ ${x} לדקה · נמדד`,
};

/** The measured label (full style), with the payload's window in days (#675, VP 15/12). */
const MEASURED_COPY: Record<AdminLocale, (x: string, days: number) => string> = {
  fr: (x, d) => `≈ ${x} / min · mesuré sur vos appels (${d} j) · aux tarifs publics`,
  en: (x, d) => `≈ ${x} / min · measured on your calls (${d} d) · at public prices`,
  he: (x, d) => `≈ ${x} לדקה · נמדד בשיחות שלכם (${d} ימים) · לפי מחירים ציבוריים`,
};

/** « 12 appels, 41,5 min » under the select / in the title (#675); « 1 appel » for one. */
const MEASURED_DETAIL: Record<AdminLocale, (calls: number, minutes: string) => string> = {
  fr: (c, m) => `${c} ${c === 1 ? "appel" : "appels"}, ${m} min`,
  en: (c, m) => `${c} ${c === 1 ? "call" : "calls"}, ${m} min`,
  he: (c, m) => `${c === 1 ? "שיחה אחת" : `${c} שיחות`}, ${m} דק׳`,
};

const COST_COPY: Record<AdminLocale, Record<Exclude<CostLabelKind, "unknown" | "measured">, (x: string) => string> & { unknown: string }> = {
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
  // Stored ALWAYS wins (VP 14/12), whatever kind the row carries.
  if (c.source === "stored") return { kind: "stored", usd: c.usdPerMinute };
  if (c.source === "measured") return measuredOf(cost) ? { kind: "measured", usd: c.usdPerMinute } : { kind: "unknown", usd: null };
  if (c.source === "code" && (c.kind === "published" || c.kind === "floor")) return { kind: c.kind, usd: c.usdPerMinute };
  return { kind: "unknown", usd: null };
}

/** A measured cost's sample, read defensively: null unless calls / windowDays are positive integers and minutes a finite number ≥ 0. */
export function measuredOf(cost: unknown): { calls: number; minutes: number; windowDays: number } | null {
  if (!cost || typeof cost !== "object") return null;
  const c = cost as { source?: unknown; calls?: unknown; minutes?: unknown; windowDays?: unknown };
  if (c.source !== "measured") return null;
  const posInt = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0;
  if (!posInt(c.calls) || !posInt(c.windowDays)) return null;
  if (typeof c.minutes !== "number" || !Number.isFinite(c.minutes) || c.minutes < 0) return null;
  return { calls: c.calls, minutes: c.minutes, windowDays: c.windowDays };
}

/** « 12 appels, 41,5 min » for a measured cost (the locale's decimal separator); null for every other cost. */
export function measuredDetail(cost: unknown, locale: AdminLocale = "fr"): string | null {
  const m = costKind(cost).kind === "measured" ? measuredOf(cost) : null;
  if (!m) return null;
  const minutes = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(m.minutes);
  return MEASURED_DETAIL[locale](m.calls, minutes);
}

/** USD in the admin's locale: 2 decimals (0.048 → 0,05), 3 under 0.02 so a small floor keeps its figure (0.014 → 0,014). */
export function formatUsdPerMinute(usd: number, locale: AdminLocale = "fr"): string {
  const digits = usd > 0 && usd < 0.02 ? 3 : 2;
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: digits }).format(usd);
}

/**
 * THE ABSENT / NULL RULE (VP 14/12), for every caller:
 *   `cost` ABSENT (undefined: a tenant response, or a server without the
 *     field) → NOTHING: no price, no « prix inconnu », no line;
 *   `cost: null` (an ADMIN response, no figure) → « prix inconnu »;
 *   a figure → its label (precedence above; a malformed one → « prix inconnu »).
 */
export function engineCostLabel(cost: unknown, locale: AdminLocale = "fr", style: CostLabelStyle = "full"): string | null {
  if (cost === undefined) return null;
  const { kind, usd } = costKind(cost);
  const copy = COST_COPY[locale];
  if (kind === "unknown" || usd === null) return copy.unknown;
  const x = formatUsdPerMinute(usd, locale);
  // short: the reception select's options; compact: its list under the select (the stored suffix kept there).
  // #691 (VP 15/12): the compact list names a measured price as such; the select's own option stays short.
  if (style === "compact" && kind === "measured") return COMPACT_MEASURED[locale](x);
  if (style === "short" || (style === "compact" && kind !== "stored")) return SHORT_COPY[locale][kind](x);
  if (kind === "measured") return MEASURED_COPY[locale](x, measuredOf(cost)!.windowDays);
  return copy[kind](x);
}

/** An option's text in a dropdown: « name — its cost label », or the name alone when `cost` is absent. */
export function withCostLabel(name: string, cost: unknown, locale: AdminLocale = "fr", style: CostLabelStyle = "full"): string {
  const label = engineCostLabel(cost, locale, style);
  return label === null ? name : `${name} — ${label}`;
}

/** Whether a response is priced (an admin one): at least one option carries a `cost` key (null counts). The line under the select shows only then. */
export function anyCostKey(options: ReadonlyArray<object>): boolean {
  return options.some((o) => Object.prototype.hasOwnProperty.call(o, "cost") && (o as { cost?: unknown }).cost !== undefined);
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

/** #691 (VP 15/12): the line's sentence explaining a MEASURED price, with the payload's window in days. */
const MEASURED_NOTE: Record<AdminLocale, (days: number) => string> = {
  fr: (d) => `"mesuré" = vos appels réels des ${d} derniers jours, consignes comprises, aux tarifs publics.`,
  en: (d) => `"measured" = your real calls of the last ${d} days, instructions included, at public prices.`,
  he: (d) => `"נמדד" = השיחות האמיתיות שלכם ב-${d} הימים האחרונים, כולל ההנחיות, לפי מחירים ציבוריים.`,
};
const NOTE_HEAD: Record<AdminLocale, string> = {
  fr: "Prix du moteur seul, hors téléphonie.",
  en: "Engine price only, telephony excluded.",
  he: "מחיר המנוע בלבד, ללא טלפוניה.",
};

/**
 * The line under the engine select, for the costs ON SCREEN (VP 15/12): it
 * explains only the labels shown.
 *   a floor row shown    → today's « "dès ≈" = audio seul … Finance. » (byte-identical to PRICES_NOTE);
 *   a measured row shown → « "mesuré" = vos appels réels des N derniers jours … » (N = its windowDays),
 *                          after « Finance » with « ; » when a floor row shows too;
 *   neither              → the head only, no Finance part (`finance: null`).
 */
export function pricesNote(costs: readonly unknown[], locale: AdminLocale = "fr"): { before: string; finance: string | null; after: string } {
  const floor = costs.some((c) => costKind(c).kind === "floor");
  const measured = costs.map((c) => (costKind(c).kind === "measured" ? measuredOf(c) : null)).find((m) => m !== null);
  const m = measured ? MEASURED_NOTE[locale](measured.windowDays) : null;
  if (floor) {
    const base = PRICES_NOTE[locale];
    return m ? { ...base, after: `${locale === "fr" ? " ; " : "; "}${m}` } : base;
  }
  return { before: m ? `${NOTE_HEAD[locale]} ${m}` : NOTE_HEAD[locale], finance: null, after: "" };
}

