// Which rooms had their agent asked for (start.ts), and the inbound call
// config's check on it. SERVER-ONLY.
import { eq, sql } from "drizzle-orm";

import { callIdFromRequest, callIdOfRoom } from "@/lib/call-id";
import type { CcTrySlot } from "@/lib/cc-voice-try/close";
import { CC_TRY_CONFIG_MS, CC_TRY_LIMITS, isCcTryRoom } from "@/lib/cc-voice-try/policy";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";
import { parseRateLimitLedger, type RateLimitLedger } from "@/lib/rate-limit-db-core";

async function ledger(): Promise<RateLimitLedger> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, `rate_limit:${CC_TRY_LIMITS.started.bucket}`)).limit(1);
  return parseRateLimitLedger(row?.value);
}

/** Whether the bucket holds this key. Throws on a database error. */
export async function ccTryRecorded(key: string): Promise<boolean> {
  return Object.hasOwn(await ledger(), key);
}

/** The started rooms and when (epoch ms). Throws on a database error. */
export async function ccTryStartedRooms(): Promise<{ room: string; at: number }[]> {
  return Object.entries(await ledger()).flatMap(([room, times]) => (isCcTryRoom(room) ? [{ room, at: Math.max(...times) }] : []));
}

/** The running slot, if held, and its age on the database's clock. Throws on a database error. */
export async function ccTryRunning(): Promise<(CcTrySlot & { ageMs: number }) | null> {
  const { bucket, windowMs } = CC_TRY_LIMITS.running;
  const [row] = await db
    .select({ value: appSettings.value, now: sql<string>`(extract(epoch from clock_timestamp()) * 1000)::bigint` })
    .from(appSettings)
    .where(eq(appSettings.key, `rate_limit:${bucket}`))
    .limit(1);
  for (const [room, times] of Object.entries(parseRateLimitLedger(row?.value))) {
    const at = Math.max(...times);
    const ageMs = Number(row.now) - at;
    if (ageMs < windowMs) return { room, at, ageMs };
  }
  return null;
}

/** Whether this call id is the running room's, early enough for its agent to join. Throws on a database error. */
export async function ccTryServable(callId: string, running = ccTryRunning): Promise<boolean> {
  const slot = await running();
  return slot !== null && callIdOfRoom(slot.room) === callId && slot.ageMs < CC_TRY_CONFIG_MS;
}

/** Whether this call id is a started room's. Throws on a database error. */
export async function ccTryStartedCall(callId: string): Promise<boolean> {
  return (await ccTryStartedRooms()).some(({ room }) => callIdOfRoom(room) === callId);
}

/** The answer on which the worker ends the session without a word. */
export const ccTryRefused = () => Response.json({ error: "unknown_number" }, { status: 404 });

/**
 * The inbound call config's part. Null = not concerned: the route answers as
 * it always does. A request with neither an account nor a number, for a
 * started room, is refused: its visitor left before the session knew them.
 * An account or a number costs no read.
 */
export async function ccTryInboundRefusal(
  req: { headers: { get(name: string): string | null }; nextUrl: { searchParams: URLSearchParams } },
  startedCall: (callId: string) => Promise<boolean> = ccTryStartedCall,
): Promise<Response | null> {
  const q = req.nextUrl.searchParams;
  if (q.get("userId") || q.get("phone")) return null;
  const callId = callIdFromRequest(req);
  return callId && (await startedCall(callId).catch(() => false)) ? ccTryRefused() : null;
}
