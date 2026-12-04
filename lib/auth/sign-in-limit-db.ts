// The sign-in guess counters in the database — SERVER-ONLY. Rule and keys:
// lib/auth/sign-in-limit.ts.
//
// Storage, no migration: one app_settings row per counter.
//   sign_in_limit:ip:<hmac>    JSON [epoch ms, ...]  failures (+ in-flight attempts) of one client IP
//   sign_in_limit:pair:<hmac>  JSON [epoch ms, ...]  same, for one (account or address) × IP pair
//   sign_in_limit:day:<uuid>   JSON {"d":"YYYY-MM-DD","n":N}  failures of one account on one UTC day
// Keys are HMACs (or an account id); values are timestamps and counts. No
// address, no IP, no password. A row holds at most the limit's entries.
// Time is the database clock, so every replica agrees on the window, and the
// counts survive restarts and deploys.
//
// reserve: one transaction locks the two rows (SELECT … FOR UPDATE, in key
// order: no deadlock between two attempts), decides, and appends `now` to
// both when allowed. Concurrent attempts queue on the row lock, so no burst
// can run more compares than the limit. refund removes that one timestamp
// again (a successful sign-in).
// Stale rows (no write for a window, or a day counter older than 2 days) are
// deleted at most once a minute per process.

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { SIGN_IN_LIMIT, type SignInLimitKeys } from "@/lib/auth/sign-in-limit";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

export const SIGN_IN_LIMIT_PREFIX = "sign_in_limit:";
const ipRow = (k: string) => `${SIGN_IN_LIMIT_PREFIX}ip:${k}`;
const pairRow = (k: string) => `${SIGN_IN_LIMIT_PREFIX}pair:${k}`;
const dayRow = (accountId: string) => `${SIGN_IN_LIMIT_PREFIX}day:${accountId}`;

function parseTimes(raw: unknown): number[] {
  if (typeof raw !== "string") return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((t): t is number => typeof t === "number" && Number.isFinite(t)) : [];
  } catch {
    return [];
  }
}

export type SignInReservation = { ok: true; at: number } | { ok: false };

/** Checks both counters and, when both are under their limit, records this attempt in both. */
export async function reserveSignInAttempt(keys: SignInLimitKeys): Promise<SignInReservation> {
  const ip = ipRow(keys.ipKey);
  const pair = pairRow(keys.pairKey);
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO app_settings (key, value, updated_at) VALUES (${ip}, '[]', now()), (${pair}, '[]', now())
      ON CONFLICT (key) DO NOTHING
    `);
    const rows = rowsOf(
      (await tx.execute(sql`
        SELECT key, value, (extract(epoch from clock_timestamp()) * 1000)::bigint AS now_ms
          FROM app_settings WHERE key IN (${ip}, ${pair}) ORDER BY key FOR UPDATE
      `)) as Rows,
    ) as { key: string; value: string; now_ms: string | number }[];
    if (rows.length !== 2) throw new Error("sign-in limiter: counter rows missing");
    const now = Number(rows[0].now_ms);
    const live = (k: string) =>
      parseTimes(rows.find((r) => r.key === k)?.value)
        .filter((t) => now - t < SIGN_IN_LIMIT.windowMs)
        .sort((a, b) => a - b);
    const ipTimes = live(ip);
    const pairTimes = live(pair);
    if (ipTimes.length >= SIGN_IN_LIMIT.perIp || pairTimes.length >= SIGN_IN_LIMIT.perPair) {
      return { ok: false } as const;
    }
    await tx.execute(sql`
      UPDATE app_settings SET value = CASE key
          WHEN ${ip} THEN ${JSON.stringify([...ipTimes, now])}
          ELSE ${JSON.stringify([...pairTimes, now])} END,
        updated_at = now()
       WHERE key IN (${ip}, ${pair})
    `);
    return { ok: true, at: now } as const;
  });
  sweepStale();
  return result;
}

/** Gives back the slot of a successful attempt: removes ONE `at` from each of its two counters. */
export async function refundSignInAttempt(keys: SignInLimitKeys, at: number): Promise<void> {
  const ip = ipRow(keys.ipKey);
  const pair = pairRow(keys.pairKey);
  await db.transaction(async (tx) => {
    const rows = rowsOf(
      (await tx.execute(sql`
        SELECT key, value FROM app_settings WHERE key IN (${ip}, ${pair}) ORDER BY key FOR UPDATE
      `)) as Rows,
    ) as { key: string; value: string }[];
    for (const r of rows) {
      const times = parseTimes(r.value);
      const i = times.indexOf(at);
      if (i < 0) continue;
      times.splice(i, 1);
      await tx.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(times)}, updated_at = now() WHERE key = ${r.key}`);
    }
  });
}

/** Counts one failure of `accountId` today (UTC, database clock); returns the day and the new count. */
export async function countAccountSignInFailure(accountId: string): Promise<{ day: string; count: number }> {
  const key = dayRow(accountId);
  const day = sql`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
  const [row] = rowsOf(
    (await db.execute(sql`
      INSERT INTO app_settings AS s (key, value, updated_at)
      VALUES (${key}, jsonb_build_object('d', ${day}, 'n', 1)::text, now())
      ON CONFLICT (key) DO UPDATE SET
        value = jsonb_build_object(
          'd', ${day},
          'n', CASE WHEN (s.value::jsonb ->> 'd') = ${day}
                    THEN COALESCE((s.value::jsonb ->> 'n')::int, 0) + 1 ELSE 1 END
        )::text,
        updated_at = now()
      RETURNING value
    `)) as Rows,
  ) as { value: string }[];
  const v = JSON.parse(row.value) as { d: string; n: number };
  return { day: v.d, count: v.n };
}

const SWEEP_EVERY_MS = 60_000;
let lastSweep = -Infinity;

/** Best effort, at most once a minute per process; never fails a sign-in. */
function sweepStale(): void {
  const now = Date.now();
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  const windowSec = Math.ceil(SIGN_IN_LIMIT.windowMs / 1000);
  void db
    .execute(sql`
      DELETE FROM app_settings
       WHERE ((starts_with(key, ${`${SIGN_IN_LIMIT_PREFIX}ip:`}) OR starts_with(key, ${`${SIGN_IN_LIMIT_PREFIX}pair:`}))
              AND updated_at < now() - make_interval(secs => ${windowSec}))
          OR (starts_with(key, ${`${SIGN_IN_LIMIT_PREFIX}day:`}) AND updated_at < now() - interval '2 days')
    `)
    .catch(() => {});
}
