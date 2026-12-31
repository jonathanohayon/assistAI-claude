// The time limits of the check before a call, and of what it writes.
// SERVER-ONLY.

import { sql } from "drizzle-orm";

import type { db } from "@/lib/db";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A lock, in the database. */
const LOCK_MS = 1_000;
/** A statement, in the database. */
const STATEMENT_MS = 2_000;
/** A transaction whose next message doesn't come, in the database (the whole of it, from PostgreSQL 17 on). */
const SILENT_MS = 10_000;
/** A whole transaction, in the code. */
export const CHECK_MS = 4_000;
/** Before that, the wait for the connection (./own-connection.ts), then its opening. */
export const WAIT_MS = 5_000;
export const OPEN_MS = 3_000;
/** All that follows one check, or a turn. */
export const AFTERWARDS_MS = 6_000;
/** The checks of a turn together; the one in progress ends. */
export const TURN_MS = 30_000;

export class TimedOut extends Error {}

/** First thing in a transaction: its locks and statements are limited until it ends. */
export const limitWaits = (tx: Pick<Tx, "execute">) =>
  tx.execute(sql`SELECT set_config(name, ms, true) FROM (VALUES
    ('lock_timeout', ${String(LOCK_MS)}), ('statement_timeout', ${String(STATEMENT_MS)}),
    ('idle_in_transaction_session_timeout', ${String(SILENT_MS)}), ('transaction_timeout', ${String(SILENT_MS)})
  ) AS limits (name, ms) WHERE current_setting(name, true) IS NOT NULL`);

/** The database gave up on a lock (55P03) or on a statement (57014), or the code did. */
export function isTimeout(e: unknown): boolean {
  for (let x = e; x instanceof Error; x = x.cause) {
    if (x instanceof TimedOut || ["55P03", "57014"].includes((x as { code?: string }).code ?? "")) return true;
  }
  return false;
}

/**
 * `work`'s answer, or TimedOut once `ms` have passed: an answer that comes
 * later is dropped, even one that is there before the timer had its turn.
 * `work` itself can't be stopped: it asks `inTime` before a step it must no
 * longer take, which throws.
 */
export async function within<T>(ms: number, work: (inTime: () => void) => Promise<T>): Promise<T> {
  const start = performance.now();
  const inTime = () => {
    if (performance.now() - start >= ms) throw new TimedOut();
  };
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer = await Promise.race([
      work(inTime),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimedOut()), ms);
      }),
    ]);
    inTime();
    return answer;
  } finally {
    clearTimeout(timer);
  }
}

/** The same for what follows a check. Never throws: after the limit it may go on by itself, nobody waits for it. */
export async function afterwards(what: string, work: (inTime: () => void) => Promise<unknown>): Promise<void> {
  await within(AFTERWARDS_MS, work).catch((e: unknown) => console.error(`[call-check] ${what}:`, isTimeout(e) ? "timeout" : e instanceof Error ? e.name : "unknown"));
}
