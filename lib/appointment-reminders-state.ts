// The reminders job runs ONE at a time, between two reads of its state (one
// app_settings row). SERVER-ONLY.

import { eq, sql } from "drizzle-orm";

import { ReminderPlaceLost } from "@/lib/appointment-reminders-run";
import { nextRemindersState, parseRemindersState, type RemindersState } from "@/lib/appointment-reminders-schedule";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export const REMINDERS_STATE_KEY = "appointment_reminders:state";
/** pg_advisory_xact_lock key around each read + write of the row ("remind" in ASCII). */
const ROW_LOCK_KEY = 0x72656d696e64;
/**
 * How long a run is the only one. Under an hour: whatever happened to a run
 * (killed, hung, its machine gone), the next hourly one takes over.
 */
export const RUN_LEASE_MS = 50 * 60_000;
/** A run starts no new account past this: it ends before its lease does. */
export const RUN_BUDGET_MS = 40 * 60_000;

/** No send starts in the last minutes of a lease: a request can wait 5 minutes for its answer. */
const SEND_MARGIN_MS = 5 * 60_000;

type Stored = RemindersState & { runningUntil?: number };

const parseUntil = (value: string | undefined): number | null => {
  try {
    const until = (JSON.parse(value ?? "null") as Stored | null)?.runningUntil;
    return typeof until === "number" ? until : null;
  } catch {
    return null; // unreadable row: nobody is running
  }
};
const readRow = async (q: Pick<typeof db, "select">) => (await q.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, REMINDERS_STATE_KEY)).limit(1))[0]?.value;

/** One short transaction: reads the row, and stores what `next` returns (null = nothing). */
async function update(next: (state: RemindersState, runningUntil: number | null) => Stored | null): Promise<RemindersState | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ROW_LOCK_KEY}::bigint)`);
    const row = await readRow(tx);
    const state = parseRemindersState(row);
    const stored = next(state, parseUntil(row));
    if (!stored) return null;
    const value = JSON.stringify(stored);
    const updatedAt = new Date();
    await tx.insert(appSettings).values({ key: REMINDERS_STATE_KEY, value, updatedAt }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt } });
    return state;
  });
}

/**
 * Runs `job` with the state left by the last FINISHED run, then stores the new
 * one. Another run still going → "busy", nothing is sent. A run that throws
 * gives its place back at once; one whose process dies loses it when its lease
 * ends. Neither changes the state, so the next one starts over (each
 * appointment is still reminded once: appointment_reminders).
 *
 * `holdsPlace` tells the job whether it may still send. What it already sent is
 * recorded per appointment whatever happens to its place; only the "done for
 * the day" marks are dropped.
 *
 * A lease in the row, not a transaction held for the whole run: when Postgres
 * closes a connection inside a transaction, postgres.js throws outside any
 * promise and takes the web server down.
 */
export async function withRemindersRun<T>(now: Date, job: (state: RemindersState, holdsPlace: () => Promise<boolean>) => Promise<{ result: T; done: Record<string, string>; told: Record<string, string> }>): Promise<T | "busy"> {
  const mine = now.getTime() + RUN_LEASE_MS;
  const before = await update((state, until) => (until !== null && until > now.getTime() ? null : { ...state, runningUntil: mine }));
  if (!before) return "busy";
  const holdsPlace = async () => Date.now() < mine - SEND_MARGIN_MS && parseUntil(await readRow(db)) === mine;
  let out: Awaited<ReturnType<typeof job>>;
  try {
    out = await job(before, holdsPlace);
  } catch (e) {
    await update((state, until) => (until === mine ? state : null)).catch(() => {}); // else: its lease ends by itself
    throw e;
  }
  const { result, ...days } = out;
  if (!(await update((state, until) => (until === mine ? nextRemindersState(state, now, days) : null)))) throw new ReminderPlaceLost();
  return result;
}
