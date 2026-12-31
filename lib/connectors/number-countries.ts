// The countries a vox account can take a number in. SERVER-ONLY.
//
// The hourly cron (app/api/cron/connector-numbers) reads every country at the
// supplier (./number-country-rule.ts) and stores the verdicts in app_settings.
// Pages and searches read that row and never wait on the supplier. Older than a
// day, absent or unreadable → Israel alone, as before this list existed.
// A purchase asks the supplier again (recheckOffer).

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { appSettings, users } from "@/lib/db/schema";
import { canonicalTimeZone } from "@/lib/account-timezone";
import { displayTimeZone } from "@/lib/display-timezone";
import { logEvent } from "@/lib/logger";
import type { ProviderKind } from "@/lib/phone/provider";

import { NUMBER_COUNTRY_REASONS, type NumberCountries, type NumberCountry, type NumberCountryReason } from "./number-country-kind";
import {
  ALWAYS_OPEN_COUNTRY,
  checkCountry,
  type Closing,
  CLOSING_TESTS,
  DIAL_CODES,
  NUMBER_TYPES,
  type CountryVerdict,
  type NumberCountryReader,
  type NumberType,
  usableNumber,
} from "./number-country-rule";
import { connectorNumbersMode, WORLD_NUMBERS_OPEN } from "./numbers-switch";

export const NUMBER_COUNTRIES_KEY = "number_countries";
/** The list serves for a day; the cron reads it again a few hours before, so one failed read closes nothing. */
export const LIST_VALID_MS = 24 * 3600_000;
export const LIST_REFRESH_MS = 20 * 3600_000;
/**
 * Raise it when the rule changes: a list read under an older rule keeps
 * serving, and the next hourly run reads again instead of waiting.
 * 2 (22/12/2026): a rule that asks for nothing no longer closes a country, and
 * each closed country says which test closed it.
 */
const LIST_VERSION = 2;
/** Countries read at once. */
const PARALLEL = 4;

/** Swappable by the tests; production never reassigns it. The real reader is loaded only when used. */
export const numberCountryDeps = {
  worldOpen: (): boolean => WORLD_NUMBERS_OPEN,
  now: (): Date => new Date(),
  reader: async (): Promise<NumberCountryReader> => (await import("@/lib/twilio-number-countries")).twilioCountryReader,
};

/** What an offer sells: `monthlyUsd` null = not known (Israel, before the first list). */
export type NumberTerms = { country: string; type: NumberType; monthlyUsd: number | null };
type OpenRow = { code: string; type: NumberType; monthlyUsd: number };
/** `v` and the closing test: absent from a list stored before version 2. */
type ClosedRow = { code: string; reason: NumberCountryReason } & Partial<Closing>;
type Stored = { v?: number; at: number; open: OpenRow[]; closed: ClosedRow[]; israelUsd: number | null };

// ── The stored list ─────────────────────────────────────────────────────

function parseStored(raw: string | undefined): Stored | null {
  try {
    const s = JSON.parse(raw ?? "null") as Stored | null;
    if (!s || typeof s.at !== "number" || !Array.isArray(s.open) || !Array.isArray(s.closed)) return null;
    if (!s.open.every((o) => typeof o.code === "string" && NUMBER_TYPES.includes(o.type) && typeof o.monthlyUsd === "number")) return null;
    return s;
  } catch {
    return null;
  }
}

const servesNow = (s: Stored) => numberCountryDeps.now().getTime() - s.at < LIST_VALID_MS;

/** The stored list whatever its age, or null (none, unreadable). Never throws. */
async function anyStoredList(): Promise<Stored | null> {
  try {
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, NUMBER_COUNTRIES_KEY)).limit(1);
    return parseStored(row?.value);
  } catch (e) {
    console.error("[number-countries] list not read:", (e as Error)?.name ?? "error");
    return null;
  }
}

/** The stored list, or null (none, unreadable, older than a day). Never throws. */
async function storedList(): Promise<Stored | null> {
  const s = await anyStoredList();
  return s && servesNow(s) ? s : null;
}

/** What the admin console shows: the last list, and whether it is still served. ADMIN ONLY: the caller checks. */
export type AdminNumberCountries = Pick<Stored, "at" | "open" | "closed"> & { inUse: boolean };
export async function numberCountriesForAdmin(): Promise<AdminNumberCountries | null> {
  const s = await anyStoredList();
  return s && { at: s.at, open: s.open, closed: s.closed, inUse: servesNow(s) };
}

/**
 * The cron's read: every country, then ONE admin-only line (codes and reasons
 * only). A country that can't be read is closed; more than a quarter of them =
 * a failed read, the stored list is kept until it expires. Never throws.
 */
export async function refreshNumberCountries(): Promise<"fresh" | "read" | "failed" | "dry"> {
  if (connectorNumbersMode() === "dry") return "dry";
  const now = numberCountryDeps.now().getTime();
  const kept = await storedList();
  if (kept && kept.v === LIST_VERSION && now - kept.at < LIST_REFRESH_MS) return "fresh";
  try {
    const reader = await numberCountryDeps.reader();
    const codes = [...new Set(await reader.countries())].sort();
    if (!codes.length) throw new Error("no country");
    const noDialCode = codes.filter((c) => !DIAL_CODES[c]);
    const queue = codes.filter((c) => DIAL_CODES[c] && c !== ALWAYS_OPEN_COUNTRY);
    const total = queue.length;
    const verdicts = new Map<string, CountryVerdict | "unread">();
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let c = queue.shift(); c; c = queue.shift()) {
          verdicts.set(c, await checkCountry(reader, c).catch(() => "unread" as const));
        }
      }),
    );
    const of = (keep: (v: CountryVerdict | "unread") => boolean) => [...verdicts].filter(([, v]) => keep(v)).map(([c]) => c).sort();
    const unread = of((v) => v === "unread");
    if (unread.length * 4 > total) throw new Error("too many countries unread");
    const because = (reason: NumberCountryReason) => of((v) => (v === "unread" ? reason === "unavailable" : !v.open && v.reason === reason));
    const closed = { documents: because("documents"), price: because("price"), unavailable: because("unavailable") };
    const open = [...verdicts].flatMap(([code, v]) => (v !== "unread" && v.open ? [{ code, type: v.type, monthlyUsd: v.monthlyUsd }] : []));
    const israelUsd = await reader.prices(ALWAYS_OPEN_COUNTRY).then((p) => p.local ?? null, () => null);
    // Each closed country once, with the test that closed it.
    const why = (code: string): Closing => {
      const v = verdicts.get(code);
      return !v || v === "unread" || v.open ? { test: "unread" } : { test: v.test, type: v.type, rules: v.rules };
    };
    const closedRows = NUMBER_COUNTRY_REASONS.flatMap((reason) => closed[reason].map((code) => ({ code, reason, ...why(code) })));
    const stored: Stored = {
      v: LIST_VERSION,
      at: now,
      open,
      closed: closedRows,
      israelUsd,
    };
    const value = JSON.stringify(stored);
    const updatedAt = new Date(now);
    await db.insert(appSettings).values({ key: NUMBER_COUNTRIES_KEY, value, updatedAt }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt } });
    const openCodes = [ALWAYS_OPEN_COUNTRY, ...open.map((o) => o.code).sort()];
    const say = (label: string, list: string[]) => `${label}: ${list.join(" ") || "none"}`;
    await logEvent({
      source: "web",
      event: "number_countries_read",
      message: [say("Open", openCodes), ...NUMBER_COUNTRY_REASONS.map((r) => say(r, closed[r])), say("of which not readable", unread), say("no dialling code", noDialCode)].join(" | "),
      metadata: {
        open: openCodes,
        ...closed,
        unread,
        noDialCode,
        // "FR local", under the test that closed it.
        closedBy: Object.fromEntries(CLOSING_TESTS.map((t) => [t, closedRows.filter((c) => c.test === t).map((c) => (c.type ? `${c.code} ${c.type}` : c.code))])),
      },
    });
    return "read";
  } catch (e) {
    const status = (e as { status?: unknown } | null)?.status;
    await logEvent({
      source: "web",
      event: "number_countries_failed",
      message: "Countries not read at the supplier",
      level: "error",
      metadata: { kept: kept !== null, ...(typeof status === "number" ? { status } : {}) },
    });
    return "failed";
  }
}

// ── The readers ─────────────────────────────────────────────────────────

const israel = (monthlyUsd: number | null): NumberTerms => ({ country: ALWAYS_OPEN_COUNTRY, type: "local", monthlyUsd });

/** The terms a number of `country` is sold under to an account of `site`, or null = closed. Never throws. */
export async function numberTerms(country: string, site: string | null): Promise<NumberTerms | null> {
  if (country === ALWAYS_OPEN_COUNTRY) return israel((await storedList())?.israelUsd ?? null);
  if (site !== "vox" || !numberCountryDeps.worldOpen()) return null;
  const row = (await storedList())?.open.find((o) => o.code === country);
  return row ? { country, type: row.type, monthlyUsd: row.monthlyUsd } : null;
}

/** The country whose time zones include this one, among `codes`; else null. */
export function countryOfZone(zone: string, codes: readonly string[]): string | null {
  for (const code of codes) {
    try {
      const l = new Intl.Locale(`und-${code}`) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
      if ((l.getTimeZones?.() ?? l.timeZones ?? []).includes(zone)) return code;
    } catch {
      // An engine without it: no default from the zone.
    }
  }
  return null;
}

/**
 * A stored zone that is a place, outside every country of `codes`. No zone
 * stored, one that names no place (UTC), or an engine without the zones of a
 * country → false: not known, so nothing is said.
 */
export function zoneOutside(stored: string | null | undefined, codes: readonly string[]): boolean {
  const zone = canonicalTimeZone(stored);
  if (!zone || !zone.includes("/") || zone.startsWith("Etc/")) return false;
  if (!countryOfZone("Asia/Jerusalem", [ALWAYS_OPEN_COUNTRY])) return false;
  return countryOfZone(zone, codes) === null;
}

const ISRAEL_ONLY = (): NumberCountries => ({
  countries: [{ code: ALWAYS_OPEN_COUNTRY, dialCode: DIAL_CODES[ALWAYS_OPEN_COUNTRY], available: true }],
  defaultCountry: ALWAYS_OPEN_COUNTRY,
});

/**
 * What the number step shows this account: never empty, never throws, never
 * waits on the supplier. Not a vox account, or nothing to read → Israel alone.
 */
export async function loadNumberCountries(userId: string): Promise<NumberCountries> {
  try {
    const [account] = await db.select({ site: users.site, timeZone: users.timeZone }).from(users).where(eq(users.id, userId)).limit(1);
    if (account?.site !== "vox") return ISRAEL_ONLY();
    const missing = (codes: string[]) => (zoneOutside(account.timeZone, codes) ? { ownCountryMissing: true as const } : {});
    if (!numberCountryDeps.worldOpen()) return { ...ISRAEL_ONLY(), ...missing([ALWAYS_OPEN_COUNTRY]) };
    const list = await storedList();
    // Not read, or too old: which countries are open is not known, so nothing is said of the customer's own.
    if (!list) return ISRAEL_ONLY();
    const countries: NumberCountry[] = [
      ...ISRAEL_ONLY().countries,
      ...list.open.map((o) => ({ code: o.code, dialCode: DIAL_CODES[o.code], available: true as const })),
      ...list.closed.map((c) => ({ code: c.code, dialCode: DIAL_CODES[c.code], available: false as const, reason: c.reason })),
    ].filter((c) => c.dialCode);
    countries.sort((a, b) => (a.code < b.code ? -1 : 1));
    const zone = displayTimeZone({ timeZone: account.timeZone, site: "vox" });
    const open = countries.filter((c) => c.available).map((c) => c.code);
    return { countries, defaultCountry: countryOfZone(zone, open) ?? ALWAYS_OPEN_COUNTRY, ...missing(open) };
  } catch (e) {
    console.error("[number-countries] not loaded:", (e as Error)?.name ?? "error");
    return ISRAEL_ONLY();
  }
}

// ── At purchase ─────────────────────────────────────────────────────────

export type RecheckRefusal = "country_unavailable" | "offer_expired" | "number_taken";

/**
 * The rule asked AGAIN at the supplier, just before buying `e164` under
 * `terms`: the country still open, no dearer, and this very number still for
 * sale there without an address. Israel is not asked (the written exception).
 * Throws when the supplier can't be read: nothing is bought then.
 */
export async function recheckOffer(kind: ProviderKind, terms: NumberTerms, e164: string): Promise<RecheckRefusal | null> {
  if (kind === "dry" || terms.country === ALWAYS_OPEN_COUNTRY) return null;
  const reader = await numberCountryDeps.reader();
  const v = await checkCountry(reader, terms.country);
  if (!v.open) return "country_unavailable";
  if (v.type !== terms.type || terms.monthlyUsd === null || v.monthlyUsd > terms.monthlyUsd) return "offer_expired";
  const found = await reader.numbers(terms.country, terms.type, { noAddress: true, limit: 50, contains: e164.slice(-8) });
  return found.some((n) => n.e164 === e164 && usableNumber(n, terms.country)) ? null : "number_taken";
}
