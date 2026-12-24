// The demo agent's daily ceiling, for the WHOLE demo (visitors, calls, the admin's own tries and prepares together).
//
// The worst-case cost of a request is RESERVED before it is sent and corrected afterwards, under a row lock, so
// requests that arrive together can never go past the ceiling. A request whose real cost is unknown (cut off by the
// deadline, a crash) keeps its worst case. Storage: one app_settings row { day, usedMicro } (UTC day of the
// database clock), no text. FAILS CLOSED: no database, an unreadable row → no request.
// The pure part first; the database part at the end (lazy: importing this file opens no connection).
import { sql } from "drizzle-orm";

import { db } from "@/lib/db";

export const DEMO_SPEND_KEY = "demo_agent_spend_v1";
const MICRO = 1_000_000;

/** The ceiling in US dollars a day: DEMO_AGENT_DAILY_USD (0 = no model request at all), else 1. */
export function dailyCapUsd(env: { DEMO_AGENT_DAILY_USD?: string } = process.env as { DEMO_AGENT_DAILY_USD?: string }): number {
  const raw = (env.DEMO_AGENT_DAILY_USD ?? "").trim();
  if (!raw) return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}

export type SpendLedger = { day: string; usedMicro: number };
export type Reservation = { day: string; micro: number };

/** The stored ledger. '{}' = a new row. Anything unexpected throws: the ceiling must never restart by accident. */
export function parseSpend(raw: string): SpendLedger | null {
  const v = JSON.parse(raw) as Record<string, unknown> | null;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    if (Object.keys(v).length === 0) return null;
    if (typeof v.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.day) && Number.isSafeInteger(v.usedMicro) && (v.usedMicro as number) >= 0) return { day: v.day, usedMicro: v.usedMicro as number };
  }
  throw new Error("demo agent: the spend row has an unexpected shape");
}

const usedOn = (l: SpendLedger | null, day: string) => (l?.day === day ? l.usedMicro : 0);

export function reserveSpend(l: SpendLedger | null, day: string, micro: number, capMicro: number): { next: SpendLedger; reservation: Reservation } | null {
  if (!Number.isSafeInteger(micro) || micro <= 0) throw new Error("demo agent: a reservation must be a positive whole number");
  const used = usedOn(l, day);
  return used + micro > capMicro ? null : { next: { day, usedMicro: used + micro }, reservation: { day, micro } };
}

/** The real cost instead of the worst case. A reservation of an earlier day changes nothing. */
export function settleSpend(l: SpendLedger | null, r: Reservation, actualMicro: number): SpendLedger | null {
  return l?.day === r.day ? { day: l.day, usedMicro: Math.max(0, l.usedMicro - r.micro + Math.max(0, Math.ceil(actualMicro))) } : l;
}

/** What the model client needs of the ceiling (injected in tests). */
export interface SpendGate {
  /** null = the ceiling is reached. Throws when it can't be read: no request then. */
  reserve(micro: number): Promise<Reservation | null>;
  settle(r: Reservation, actualMicro: number): Promise<void>;
}

// ── The database part ───────────────────────────────────────────────────────────────────────────────────────
type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: unknown): Record<string, unknown>[] => (Array.isArray(r) ? r : (r as Exclude<Rows, unknown[]>).rows) as Record<string, unknown>[];
const TODAY = sql`to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;

async function locked<T>(fn: (l: SpendLedger | null, day: string) => { next: SpendLedger | null; out: T }): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES (${DEMO_SPEND_KEY}, '{}', now()) ON CONFLICT (key) DO NOTHING`);
    const [row] = rowsOf(await tx.execute(sql`SELECT value, ${TODAY} AS day FROM app_settings WHERE key = ${DEMO_SPEND_KEY} FOR UPDATE`));
    const l = parseSpend(String(row.value));
    const { next, out } = fn(l, String(row.day));
    if (next && next !== l) await tx.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(next)}, updated_at = now() WHERE key = ${DEMO_SPEND_KEY}`);
    return out;
  });
}

export const dbSpendGate: SpendGate = {
  reserve: (micro) =>
    locked((l, day) => {
      const r = reserveSpend(l, day, micro, Math.floor(dailyCapUsd() * MICRO));
      return { next: r?.next ?? null, out: r?.reservation ?? null };
    }),
  settle: (r, actual) => locked((l) => ({ next: settleSpend(l, r, actual), out: undefined })),
};

/** Today's spend in dollars, the requests in progress at their worst case. */
export async function todaySpendUsd(): Promise<number> {
  const [row] = rowsOf(await db.execute(sql`SELECT (SELECT value FROM app_settings WHERE key = ${DEMO_SPEND_KEY}) AS value, ${TODAY} AS day`));
  const l = row.value == null ? null : parseSpend(String(row.value));
  return Math.round((usedOn(l, String(row.day)) / MICRO) * 10_000) / 10_000;
}
