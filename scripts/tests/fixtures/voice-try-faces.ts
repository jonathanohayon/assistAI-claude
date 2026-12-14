// #669: every face of the try card's voice row (components/vox/voice-try.ts
// VoiceTryFace), for the renders that scan the WHOLE card in every state
// (vox-home-c's « appel » / supplier scan, vox-voice-try). Mock values only.
import type { VoiceTryFace } from "../../../components/vox/voice-try";
import { VOICE_TRY_LIMIT_MS } from "../../../components/vox/voice-try";

export const VOICE_TRY_FACES: Record<string, { face: VoiceTryFace; remaining?: number | null }> = {
  idle: { face: { face: "idle" } },
  asking: { face: { face: "asking" } },
  connecting: { face: { face: "connecting" } },
  live: { face: { face: "live", elapsedMs: 12_000, limitMs: VOICE_TRY_LIMIT_MS, level: 0.5 } },
  liveLastSeconds: { face: { face: "live", elapsedMs: VOICE_TRY_LIMIT_MS - 7_000, limitMs: VOICE_TRY_LIMIT_MS, level: 0.2 } },
  endedUser: { face: { face: "ended", reason: "user", elapsedMs: 23_400 }, remaining: 1 },
  endedTimeLimitRemaining0: { face: { face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS }, remaining: 0 },
  endedTimeLimitRemaining1: { face: { face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS }, remaining: 1 },
  cappedVisitor: { face: { face: "capped", scope: "visitor" } },
  cappedActive: { face: { face: "capped", scope: "active" } },
  cappedGlobal: { face: { face: "capped", scope: "global" } },
  off: { face: { face: "off" } },
  micRefused: { face: { face: "micRefused", reason: "refused" } },
  noMicrophone: { face: { face: "micRefused", reason: "no_microphone" } },
  lost: { face: { face: "error", code: "lost" } },
  startFailed: { face: { face: "error", code: "start_failed" } },
};
