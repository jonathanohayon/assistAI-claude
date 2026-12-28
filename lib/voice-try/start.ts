// POST /api/public/voice-try/start: the second step of the vox home's voice
// try (lib/voice-try/handler.ts is the first). The page joins the room with
// its token, then asks for the agent here; the agent is sent to that room.
// SERVER-ONLY. Every I/O is injected (lib/voice-try/deps.ts wires the real ones).
//
// Request (JSON, at most 1 KB): { start } EXACTLY: the signed permit the first
// step returned. It names the room and its expiry; nothing else is read.
//
// Responses (no-store):
//   204                          the agent is on its way (also for a repeated request)
//   400 { error: "invalid_body" }   not { start: string } exactly
//   403 / 404 (empty body)       the first step's own gates (voxTryGate)
//   410 { error: "expired" }     the permit is not ours, altered or past its expiry
//   503 { error: "unavailable" } the storage or the send failed: no agent
//
// ONE AGENT PER ROOM: the room is recorded (atomic consume, bucket
// voice_try_started) BEFORE the agent is sent. A repeat finds the record and
// sends nothing. The record outlives the permit (VOICE_TRY_STARTED_KEEP_MS),
// and the hourly cleanup drops it afterwards (lib/voice-try/purge.ts).
// A send that failed is recorded too, so a repeat answers 503, not 204.

import { callIdOfRoom } from "@/lib/call-id";
import type { SiteEnv } from "@/lib/site-resolve";
import { empty, fail, readTryBody, report, voxTryGate, type VoiceTryDeps } from "@/lib/voice-try/handler";
import { VOICE_TRY_BUCKETS, VOICE_TRY_STARTED_KEEP_MS } from "@/lib/voice-try/policy";
import { readStartPermit } from "@/lib/voice-try/start-permit";

/** The record's key when sending the agent failed. */
export const failedKey = (callId: string) => `${callId}:failed`;

const startedLimit = { bucket: VOICE_TRY_BUCKETS.started, windowMs: VOICE_TRY_STARTED_KEEP_MS, perAccount: 1, global: 10_000 } as const;

export interface VoiceTryStartDeps {
  env: SiteEnv;
  now(): number;
  consume: VoiceTryDeps["consume"];
  /** Whether the started bucket holds this key (lib/voice-try/started.ts). */
  started(key: string): Promise<boolean>;
  /** Sends the agent to the room (createDispatch). */
  send(roomName: string): Promise<unknown>;
  report: VoiceTryDeps["report"];
}

const parse = (v: Record<string, unknown>): string | null => (typeof v.start === "string" ? v.start : null);

export async function handleVoiceTryStart(req: Request, deps: VoiceTryStartDeps): Promise<Response> {
  const gate = voxTryGate(req, deps.env);
  if (!gate.ok) return gate.response;
  const permit = await readTryBody(req, "start", parse);
  if (permit === null) return fail("invalid_body", 400);
  const room = readStartPermit(gate.key, permit, deps.now());
  if (!room) return fail("expired", 410);

  const callId = callIdOfRoom(room);
  const unavailable = (reason: "limiter" | "send") => {
    report(deps, { event: "voice_try_unavailable", metadata: { reason } });
    return fail("unavailable", 503);
  };
  try {
    const first = await deps.consume({ ...startedLimit, accountId: callId });
    if (!first.ok) {
      if (first.scope !== "account") return unavailable("limiter");
      // Already asked for: nothing is sent again.
      return (await deps.started(failedKey(callId))) ? fail("unavailable", 503) : empty(204);
    }
  } catch {
    return unavailable("limiter");
  }
  try {
    await deps.send(room);
  } catch {
    await deps.consume({ ...startedLimit, accountId: failedKey(callId) }).catch(() => undefined);
    return unavailable("send");
  }
  return empty(204);
}
