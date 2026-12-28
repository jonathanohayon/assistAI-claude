// The signed permit between a browser test's two steps (the token's route signs
// it, the start route reads it: the vox voice try, and the signed-in tests,
// lib/live-test/start.ts, with a key of their own): "<room>.<expiry, epoch s>.<HMAC>". SERVER-ONLY, pure.
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import { VOICE_TRY_START_TTL_SEC } from "@/lib/voice-try/policy";

/** The voice try's rooms (lib/live-test/mint.ts). */
export const TRY_ROOM = /^votry-[A-Za-z0-9_-]{12}$/;
/** The signed-in tests' rooms (lib/live-test/mint.ts). */
export const TEST_ROOM = /^(?:livetest|voicetest)-[0-9A-Za-z-]{1,100}$/;

/** The permits' key, derived from the token signer's secret. */
export const testPermitKey = (apiSecret: string): Buffer => Buffer.from(hkdfSync("sha256", apiSecret, Buffer.alloc(0), "tamara-test-start-v1", 32));
const mac = (key: Buffer, room: string, exp: number) => createHmac("sha256", key).update(`start:${room}:${exp}`, "utf8").digest("base64url");

/** The signed permit to start `roomName`, valid VOICE_TRY_START_TTL_SEC from `nowMs`. */
export function signStartPermit(key: Buffer, roomName: string, nowMs: number): string {
  const exp = Math.floor(nowMs / 1000) + VOICE_TRY_START_TTL_SEC;
  return `${roomName}.${exp}.${mac(key, roomName, exp)}`;
}

/** The room a permit names, or null (not ours, altered, expired). */
export function readStartPermit(key: Buffer, permit: string, nowMs: number, rooms: RegExp = TRY_ROOM): string | null {
  const parts = permit.split(".");
  if (parts.length !== 3) return null;
  const [room, expText, sig] = parts;
  if (!rooms.test(room) || !/^[0-9]{1,12}$/.test(expText)) return null;
  const exp = Number(expText);
  const want = Buffer.from(mac(key, room, exp), "utf8");
  const got = Buffer.from(sig, "utf8");
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return nowMs < exp * 1000 ? room : null;
}
