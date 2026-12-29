// The signed permit between the two steps: "<payload>.<HMAC>", the payload
// being the room, the expiry and the try's counts. SERVER-ONLY, pure.
import { createHmac, timingSafeEqual } from "node:crypto";

import { CC_TRY_COUNTS, CC_TRY_START_TTL_SEC, isCcTryRoom, type CcTryScope } from "@/lib/cc-voice-try/policy";

export interface CcTryPermit {
  room: string;
  /** The visitor's keyed hash (gate.ts visitorKey). */
  visitor: string;
  /** When each count was recorded (epoch ms): what gives back exactly this try. */
  at: Record<CcTryScope, number>;
}

const mac = (key: Buffer, payload: string) => createHmac("sha256", key).update(`cc-start:${payload}`, "utf8").digest("base64url");

/** Valid CC_TRY_START_TTL_SEC from `nowMs`. */
export function signPermit(key: Buffer, p: CcTryPermit, nowMs: number): string {
  const fields = [p.room, nowMs + CC_TRY_START_TTL_SEC * 1000, p.visitor, ...CC_TRY_COUNTS.map((c) => p.at[c])];
  const payload = Buffer.from(JSON.stringify(fields), "utf8").toString("base64url");
  return `${payload}.${mac(key, payload)}`;
}

/** The permit's content, or null (not ours, altered, expired). */
export function readPermit(key: Buffer, text: string, nowMs: number): CcTryPermit | null {
  const [payload, sig, ...rest] = text.split(".");
  if (!payload || !sig || rest.length > 0) return null;
  const want = Buffer.from(mac(key, payload), "utf8");
  const got = Buffer.from(sig, "utf8");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  // Signed by us: the shape is ours.
  const [room, exp, visitor, ...times] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as [string, number, string, ...number[]];
  if (!isCcTryRoom(room) || nowMs >= exp) return null;
  return { room, visitor, at: Object.fromEntries(CC_TRY_COUNTS.map((c, i) => [c, times[i]])) as Record<CcTryScope, number> };
}
