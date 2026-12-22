// The reminders job runs ONE at a time, between two reads of its state (one
// app_settings row). SERVER-ONLY.

import { eq, sql } from "drizzle-orm";

import { nextRemindersState, parseRemindersState, type RemindersState } from "@/lib/appointment-reminders-schedule";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export const REMINDERS_STATE_KEY = "appointment_reminders:state";
/** pg_try_advisory_xact_lock key of the job (any fixed bigint; "remind" in ASCII). */
const RUN_LOCK_KEY = 0x72656d696e64;

/**
 * Runs `job` with the state left by the last FINISHED run, then stores the new
 * one. Another run still going → "busy", nothing is sent. The lock lives in a
 * transaction, so a process that dies frees it; that run stores nothing and
 * the next one starts over (each appointment is still reminded once:
 * appointment_reminders).
 */
export async function withRemindersRun<T>(now: Date, job: (state: RemindersState) => Promise<{ result: T; done: Record<string, string>; told: Record<string, string> }>): Promise<T | "busy"> {
  return db.transaction(async (tx) => {
    const rows = (await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${RUN_LOCK_KEY}::bigint) AS locked`)) as unknown as { locked: boolean }[];
    if (!rows[0]?.locked) return "busy";
    const [row] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, REMINDERS_STATE_KEY)).limit(1);
    const before = parseRemindersState(row?.value);
    const { result, ...days } = await job(before);
    const value = JSON.stringify(nextRemindersState(before, now, days));
    await tx.insert(appSettings).values({ key: REMINDERS_STATE_KEY, value, updatedAt: now }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
    return result;
  });
}
