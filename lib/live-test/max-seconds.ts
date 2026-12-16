// The REAL time limit of a reception live-test session, in seconds.
//
// The worker hard-stops a session at the resolved voice profile's
// maxDurationMin (tamara-voice mapSession). The profile it receives is the
// one the call config serves: effectiveVoiceProfile(agent_configs.voice_profile)
// (lib/voice/adapters.ts fromInboundColumns), then read by the worker's own
// resolveVoiceProfile (default 30, an integer clamped to 1..60). Both steps are
// reused here, never re-implemented. The token TTL (15 min) bounds JOINING only.
//
// An outbound-agent test serves NO voiceProfile (lib/agent/legacy-fields.ts:
// the worker defaults to the default profile), so it gets the default cap.
import { resolveVoiceProfile } from "tamara-voice/engine";

import { effectiveVoiceProfile } from "@/lib/voice-profile";

/** `stored` = agent_configs.voice_profile (null / undefined = all defaults). */
export function liveTestMaxSeconds(stored: unknown): number {
  const profile = resolveVoiceProfile(JSON.parse(JSON.stringify(effectiveVoiceProfile(stored))));
  return profile.maxDurationMin * 60;
}
