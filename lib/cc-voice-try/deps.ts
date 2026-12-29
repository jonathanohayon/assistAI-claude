// Production wiring of the call-center demo's voice try. SERVER-ONLY.
import { AgentDispatchClient, ParticipantInfo_State, RoomServiceClient } from "livekit-server-sdk";

import { endRoomIn, endRoomOnce, isNotFound, takeOverRunning, type CcTryCloseDeps } from "@/lib/cc-voice-try/close";
import { report as fire, type CcTryDeps, type CcTryReport } from "@/lib/cc-voice-try/gate";
import type { CcTryTokenDeps } from "@/lib/cc-voice-try/handler";
import { mintCcTryToken } from "@/lib/cc-voice-try/mint";
import { CC_TRY_CLOSE_MS, CC_TRY_LIMITS, CC_TRY_REQUEST_TIMEOUT_SEC, CC_TRY_ROOM_PREFIX } from "@/lib/cc-voice-try/policy";
import type { CcTryStartDeps } from "@/lib/cc-voice-try/start";
import { ccTryRecorded, ccTryRunning } from "@/lib/cc-voice-try/started";
import { WORKER_AGENT_NAME } from "@/lib/live-test/mint";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit, refundRateLimit } from "@/lib/rate-limit-db";

function creds() {
  const { LIVEKIT_URL: url, LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret } = process.env;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
}

function client<T>(Client: new (host: string, key: string, secret: string, options: { requestTimeout: number }) => T): T {
  const c = creds();
  if (!c) throw new Error("cc-voice-try: not configured");
  return new Client(c.url.replace(/^ws/, "http"), c.apiKey, c.apiSecret, { requestTimeout: CC_TRY_REQUEST_TIMEOUT_SEC });
}

/** The event row: one literal name per case (the event class scan reads literals only). Ids only. */
function logReport(e: CcTryReport): Promise<void> {
  const metadata = { ...e.metadata };
  switch (e.event) {
    case "cc_voice_try_off_requested":
      return logEvent({ source: "web", level: "warn", event: "cc_voice_try_off_requested", message: "Demo voice try: requested while switched off", metadata });
    case "cc_voice_try_cap_hit":
      return logEvent({ source: "web", level: "warn", event: "cc_voice_try_cap_hit", message: "Demo voice try: a cap refused a try", metadata });
    case "cc_voice_try_unavailable":
      return logEvent({ source: "web", level: "error", event: "cc_voice_try_unavailable", message: "Demo voice try: unavailable (fail closed)", metadata });
  }
}

/** In-process throttle: a flood of refusals never claims the shared record each time. */
const THROTTLE_MS = 10 * 60 * 1000;
const lastAttempt = new Map<string, number>();

/** Logs `e` at most once a day per name and scope (shared across instances). Never throws. */
export async function reportCcTryOnce(e: CcTryReport, now = Date.now()): Promise<void> {
  const key = [e.event, ...Object.values(e.metadata)].join(":");
  if (now - (lastAttempt.get(key) ?? -Infinity) < THROTTLE_MS) return;
  lastAttempt.set(key, now);
  try {
    if ((await consumeRateLimit({ ...CC_TRY_LIMITS.eventDay, accountId: key })).ok) await logReport(e);
  } catch {
    // Best effort: the answer never depends on it.
  }
}

const common = (): CcTryDeps => ({
  env: process.env,
  now: () => Date.now(),
  consume: (args) => consumeRateLimit(args),
  refund: (args) => refundRateLimit(args),
  configured: () => creds() !== null,
  report: (e) => reportCcTryOnce(e),
});

export const ccTryTokenDeps = (): CcTryTokenDeps => ({
  ...common(),
  mint: async (input) => {
    const c = creds();
    if (!c) throw new Error("cc-voice-try: not configured");
    return mintCcTryToken(c, input);
  },
  running: ccTryRunning,
  endAgain: (slot) => void endRoomOnce(slot, closeDeps),
});

const closeDeps: CcTryCloseDeps = {
  remove: async (room) => client(RoomServiceClient).deleteRoom(room),
  release: ({ room, at }) => refundRateLimit({ bucket: CC_TRY_LIMITS.running.bucket, accountId: room, at }),
  later: (run, ms) => void setTimeout(run, ms).unref(),
  failed: () => fire({ report: (e) => reportCcTryOnce(e) }, { event: "cc_voice_try_unavailable", metadata: { reason: "close" } }),
};

export const ccTryStartDeps = (): CcTryStartDeps => ({
  ...common(),
  joined: async (room) => {
    try {
      return (await client(RoomServiceClient).listParticipants(room)).some(
        (p) => p.identity.startsWith(CC_TRY_ROOM_PREFIX) && p.state !== ParticipantInfo_State.DISCONNECTED,
      );
    } catch (e) {
      if (isNotFound(e)) return false;
      throw e;
    }
  },
  recorded: ccTryRecorded,
  send: async (room) => client(AgentDispatchClient).createDispatch(room, WORKER_AGENT_NAME),
  closeLater: (slot) => endRoomIn(slot, CC_TRY_CLOSE_MS, closeDeps),
});

/** At server start: the room still running (boot.ts). */
export const takeOverRunningRoom = (): Promise<void> =>
  takeOverRunning(ccTryRunning, { ...closeDeps, unreadable: () => console.error("[cc-voice-try] the running room could not be read at start; trying again") });
