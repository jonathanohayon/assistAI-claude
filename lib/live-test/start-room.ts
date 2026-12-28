// Sends the agent to a browser test's room, ONCE per room: the vox home's
// voice try (lib/voice-try/start.ts) and the signed-in microphone tests
// (lib/live-test/start.ts). SERVER-ONLY; every I/O injected.
//
// The room is recorded (atomic consume, bucket voice_try_started: a hash of
// the room name) BEFORE the agent is sent. A repeat finds the record and sends
// nothing. A send that failed is recorded too, so a repeat reads "send".
import { callIdOfRoom } from "@/lib/call-id";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { VOICE_TRY_BUCKETS, VOICE_TRY_STARTED_KEEP_MS } from "@/lib/voice-try/policy";

const LIMIT = { bucket: VOICE_TRY_BUCKETS.started, windowMs: VOICE_TRY_STARTED_KEEP_MS, perAccount: 1, global: 10_000 } as const;
const failedKey = (callId: string) => `${callId}:failed`;

export interface StartRoomDeps {
  consume(args: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }): Promise<RateLimitResult>;
  /** Whether the started bucket holds this key (lib/voice-try/started.ts). */
  started(key: string): Promise<boolean>;
  /** Sends the agent to the room (lib/live-test/send-agent.ts). */
  send(roomName: string): Promise<unknown>;
}

/** "ok" = the agent is on its way (sent now or before); else what failed: the storage, or the send. */
export async function startRoom(room: string, deps: StartRoomDeps): Promise<{ ok: true } | { ok: false; reason: "limiter" | "send"; repeat?: true; error?: unknown }> {
  const callId = callIdOfRoom(room);
  try {
    const first = await deps.consume({ ...LIMIT, accountId: callId });
    if (!first.ok) {
      if (first.scope !== "account") return { ok: false, reason: "limiter" };
      return (await deps.started(failedKey(callId))) ? { ok: false, reason: "send", repeat: true } : { ok: true };
    }
  } catch (error) {
    return { ok: false, reason: "limiter", error };
  }
  try {
    await deps.send(room);
    return { ok: true };
  } catch (error) {
    await deps.consume({ ...LIMIT, accountId: failedKey(callId) }).catch(() => undefined);
    return { ok: false, reason: "send", error };
  }
}
