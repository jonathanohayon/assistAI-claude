// Which voice-try rooms were started (lib/voice-try/start.ts), and the call
// config's check on it. SERVER-ONLY.
import { eq } from "drizzle-orm";

import { callIdFromRequest } from "@/lib/call-id";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";
import { parseRateLimitLedger } from "@/lib/rate-limit-db-core";
import { TRY_ACCOUNT_ID } from "@/lib/voice-try/ids";
import { VOICE_TRY_BUCKETS } from "@/lib/voice-try/policy";

/** Whether the started bucket holds this key. Throws on a database error. */
export async function voiceTryStarted(key: string): Promise<boolean> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, `rate_limit:${VOICE_TRY_BUCKETS.started}`)).limit(1);
  return Object.hasOwn(parseRateLimitLedger(row?.value), key);
}

/** The answer on which the worker ends the session without a word (its src/config-refusal.ts). */
const refused = () => Response.json({ error: "unknown_number" }, { status: 404 });

/**
 * The voice try's part of the call config. Null = not concerned: the config
 * route answers as it always does.
 *   - the try account: served only for a room that was started (a storage
 *     failure counts as not started);
 *   - neither an account nor a number: a started try room is refused (its
 *     visitor left before the session knew them); anything else, a storage
 *     failure included, is not concerned.
 * Any other account, or a number without an account, costs no read.
 */
export async function voiceTryConfigRefusal(
  req: { headers: { get(name: string): string | null }; nextUrl: { searchParams: URLSearchParams } },
  started: (key: string) => Promise<boolean> = voiceTryStarted,
): Promise<Response | null> {
  const userId = req.nextUrl.searchParams.get("userId");
  const isTry = userId === TRY_ACCOUNT_ID;
  if (!isTry && (userId || req.nextUrl.searchParams.get("phone"))) return null;
  const callId = callIdFromRequest(req);
  const known = callId ? await started(callId).catch(() => false) : false;
  return known === isTry ? null : refused();
}
