// The signed permit between the voice try's two steps (handler.ts signs it,
// start.ts reads it): "<room>.<expiry, epoch s>.<HMAC>". SERVER-ONLY, pure.
import { createHmac, timingSafeEqual } from "node:crypto";

import { VOICE_TRY_START_TTL_SEC } from "@/lib/voice-try/policy";

const ROOM_RE = /^votry-[A-Za-z0-9_-]{12}$/;
const mac = (key: Buffer, room: string, exp: number) => createHmac("sha256", key).update(`start:${room}:${exp}`, "utf8").digest("base64url");

/** The signed permit to start `roomName`, valid VOICE_TRY_START_TTL_SEC from `nowMs`. */
export function signStartPermit(key: Buffer, roomName: string, nowMs: number): string {
  const exp = Math.floor(nowMs / 1000) + VOICE_TRY_START_TTL_SEC;
  return `${roomName}.${exp}.${mac(key, roomName, exp)}`;
}

/** The room a permit names, or null (not ours, altered, expired). */
export function readStartPermit(key: Buffer, permit: string, nowMs: number): string | null {
  const parts = permit.split(".");
  if (parts.length !== 3) return null;
  const [room, expText, sig] = parts;
  if (!ROOM_RE.test(room) || !/^[0-9]{1,12}$/.test(expText)) return null;
  const exp = Number(expText);
  const want = Buffer.from(mac(key, room, exp), "utf8");
  const got = Buffer.from(sig, "utf8");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return nowMs < exp * 1000 ? room : null;
}
