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
// ONE AGENT PER ROOM: lib/live-test/start-room.ts. The record outlives the
// permit (VOICE_TRY_STARTED_KEEP_MS); the hourly cleanup drops it afterwards
// (lib/voice-try/purge.ts).

import { startRoom, type StartRoomDeps } from "@/lib/live-test/start-room";
import type { SiteEnv } from "@/lib/site-resolve";
import { empty, fail, readTryBody, report, voxTryGate, type VoiceTryDeps } from "@/lib/voice-try/handler";
import { readStartPermit } from "@/lib/voice-try/start-permit";

export interface VoiceTryStartDeps extends StartRoomDeps {
  env: SiteEnv;
  now(): number;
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

  const r = await startRoom(room, deps);
  if (r.ok) return empty(204);
  if (!r.repeat) report(deps, { event: "voice_try_unavailable", metadata: { reason: r.reason } });
  return fail("unavailable", 503);
}
