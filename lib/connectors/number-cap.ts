// The GLOBAL daily cap on connector-number purchases + the admin alerts that
// watch them, SERVER-ONLY (used by lib/connectors/numbers.ts claimNumber).
//
// The cap: at most CONNECTOR_NUMBER_DAILY_CAP purchases started in the last
// 24 h (rolling) ACROSS ALL ACCOUNTS. A claim at the cap → 409
// daily_purchase_cap, nothing bought. ADMIN accounts are counted but never
// blocked (the watched purchase test must not be blocked by trials).
//
// What counts as a purchase (connector_number_claims created in the window):
//   pending   → a purchase in flight (the row is committed before buying);
//   unknown   → the purchase's answer was lost (timeout): it may be bought;
//   active    → bought;
//   releasing → bought, being released (it was billed);
//   released  → bought then released (it was billed);
//   failed WITH a provider SID → bought, then rolled back (a real Twilio
//               purchase that failed after the buy: the SID is stored).
// Not counted: failed without a SID = the purchase itself failed (nothing
// bought), or a crashed pending settled by the cleanup with no number.
//
// Concurrency: the count runs under a transaction-scoped advisory lock with a
// fixed key (CAP_LOCK_KEY), held until the claim's "pending" row commits, so
// two claims racing at cap-1 never both buy.
//
// The alerts: one per purchase (key number_purchased:<claimId>, never deduped
// away; "info": waits for the morning outside quiet hours), one per HOUR when
// the cap is hit (VP 04/12; key number_cap_hit:<YYYY-MM-DDTHH>, the Israel
// calendar hour, deduped 1 h; "critical": sent at any hour). Never the full number (last 2 digits only), no
// e-mail, no secret.

import { sql } from "drizzle-orm";

import { connectorNumberClaims } from "@/lib/db/schema";
import type { db } from "@/lib/db";

import { purchaseReachedSql } from "./number-entitlement";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const DEFAULT_DAILY_CAP = 5;
export const CAP_WINDOW_HOURS = 24;
/** pg_advisory_xact_lock key of the cap (any fixed bigint; "tvcap" in ASCII). */
export const CAP_LOCK_KEY = 0x7476636170;
/** The claim statuses counted as a purchase (+ failed with a provider SID: see above). ONE predicate: purchaseReachedSql. */
export const CAP_COUNTED_STATUSES = ["pending", "unknown", "active", "releasing", "released"] as const;

const warned = new Set<string>();

/** CONNECTOR_NUMBER_DAILY_CAP: a positive integer; unset → 5; invalid → 5 + one console error per bad value. */
export function connectorNumberDailyCap(raw: string | undefined = process.env.CONNECTOR_NUMBER_DAILY_CAP): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_DAILY_CAP;
  const v = raw.trim();
  if (/^\d+$/.test(v) && Number(v) > 0 && Number.isSafeInteger(Number(v))) return Number(v);
  if (!warned.has(v)) {
    warned.add(v);
    console.error(`[connector-numbers] CONNECTOR_NUMBER_DAILY_CAP=${JSON.stringify(v)} is not a positive integer: using ${DEFAULT_DAILY_CAP}`);
  }
  return DEFAULT_DAILY_CAP;
}

const noPause = async (): Promise<void> => {};
let afterCount: () => Promise<void> = noPause;

/**
 * TESTS ONLY: a pause after the count (the race test forces two claims to
 * overlap with it, to prove the lock). Throws in production; `null` resets
 * the no-op default. A source guard keeps every caller under scripts/tests.
 */
export function setCapAfterCountForTests(fn: (() => Promise<void>) | null): void {
  if (process.env.NODE_ENV === "production") throw new Error("setCapAfterCountForTests: test-only, refused in production");
  afterCount = fn ?? noPause;
}

/** The purchases of the last 24 h (all accounts), no lock: what a page shows (./number-availability.ts). */
export async function countRecentPurchases(r0: Pick<typeof db, "execute">): Promise<number> {
  const C = connectorNumberClaims;
  const r = (await r0.execute(sql`SELECT count(*)::int AS n FROM ${C}
    WHERE ${C.createdAt} > now() - make_interval(hours => ${CAP_WINDOW_HOURS}::int)
      AND ${purchaseReachedSql()}`)) as unknown;
  const rows = (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<{ n: number }>;
  return Number(rows[0]?.n ?? 0);
}

/** Inside the claim's transaction: takes the cap lock, then counts (countRecentPurchases). */
export async function lockAndCountRecentPurchases(tx: Tx): Promise<number> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${CAP_LOCK_KEY})`);
  const n = await countRecentPurchases(tx);
  await afterCount();
  return n;
}

/** "+15559720001" → "+*********01": every digit but the last 2 masked. */
export function maskE164(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  if (digits.length <= 2) return "+**";
  return `+${"*".repeat(digits.length - 2)}${digits.slice(-2)}`;
}

/** The Israel calendar day (YYYY-MM-DD) of `now`: the cap-hit alert's key. */
export function israelDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export type PurchaseAlertInput = {
  claimId: string;
  accountId: string;
  site: string;
  plan: "trial" | "paid" | "admin";
  country: string;
  /** null = not known. */
  monthlyUsd: number | null;
  e164: string;
  count: number;
  cap: number;
};

/** The per-purchase alert: account id, site, trial / paid, country, monthly price, the masked number, count / cap. */
export function purchaseAlert(p: PurchaseAlertInput) {
  return {
    key: `number_purchased:${p.claimId}`,
    subject: "Connector number purchased",
    severity: "info" as const,
    dedupMs: CAP_WINDOW_HOURS * 3600_000,
    body: [
      `Account: ${p.accountId}`,
      `Site: ${p.site}`,
      `Plan: ${p.plan}`,
      `Country: ${p.country}`,
      `Price: ${p.monthlyUsd === null ? "not known" : `$${p.monthlyUsd.toFixed(2)} a month`}`,
      `Number: ${maskE164(p.e164)}`,
      `Purchases in the last 24 h: ${p.count} / ${p.cap}`,
      `Claim: ${p.claimId}`,
    ].join("\n"),
  };
}

/**
 * The supplier REFUSED a purchase (nothing bought), at most once an hour per
 * country: it may now ask for an address where it did not. `text`: its answer,
 * of which only the numeric code is kept.
 */
export function purchaseRefusedAlert(p: { claimId: string; country: string; accountId: string; text: string }) {
  const code = /"code"\s*:\s*(\d{3,6})/.exec(p.text)?.[1];
  return {
    key: `number_purchase_refused:${p.country}`,
    subject: "Connector number purchase refused by the supplier",
    severity: "warning" as const,
    dedupMs: 3600_000,
    body: [
      `Country: ${p.country}`,
      `Supplier code: ${code ?? "none"}`,
      `Account: ${p.accountId}`,
      `Claim: ${p.claimId}`,
      "Nothing was bought. If it repeats, the country may now need an address or documents.",
    ].join("\n"),
  };
}

/** The Israel calendar hour (YYYY-MM-DDTHH) of `now`: the cap-hit alert's key. */
export function israelHour(now: Date = new Date()): string {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(now);
  return `${israelDay(now)}T${hour.padStart(2, "0")}`;
}

/** The cap-hit alert, at most once an hour (VP 04/12: the cap is the second brake, a hit is watched). */
export function capHitAlert(p: { hour: string; count: number; cap: number; accountId: string; site: string }) {
  return {
    key: `number_cap_hit:${p.hour}`,
    subject: "Connector number daily cap reached",
    // VP 03/12: critical = sent at any hour (a cap hit at night must wake someone).
    severity: "critical" as const,
    dedupMs: 3600_000,
    body: [
      `The global cap on connector-number purchases was reached: ${p.count} / ${p.cap} in the last 24 h.`,
      `Refused account: ${p.accountId} (site ${p.site}).`,
      "Further claims are refused (409 daily_purchase_cap) until the window frees up; admin accounts are not blocked.",
      "Raise CONNECTOR_NUMBER_DAILY_CAP only if these purchases are expected.",
    ].join("\n"),
  };
}
