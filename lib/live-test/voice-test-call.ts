// The call config side of the vox microphone test (M4): the effective voice
// the worker gets for a `voiceTest` session. SERVER-ONLY, FAIL-SAFE: never
// throws, never rejects, never writes; null = serve the SAVED voice unchanged.

import type { AppliedTestProfile, VoiceTestMarker } from "@/lib/live-test/voice-test-profile";
import { applyTestProfile, testProfileBase } from "@/lib/live-test/voice-test-profile";
import type { Voice } from "@/lib/voice/contract";
import { currentInboundVoice } from "@/lib/voice/store";
import type { InboundVoiceColumns } from "@/lib/voice/adapters";

export async function voiceTestVoiceSafely(args: {
  marker: VoiceTestMarker;
  /** The connector the call was routed to (null: none). */
  routedConnectorId: string | null;
  /** That connector's saved voice (null: it has none of its own). */
  connectorVoice: Voice | null;
  /** The account's agent settings (its saved voice). */
  config: InboundVoiceColumns & { voiceConfig: unknown };
}): Promise<AppliedTestProfile | null> {
  try {
    const { marker } = args;
    // A connectorId that is not the routed connector (another account's, a
    // deleted or disabled one): the override is ignored, the default served.
    if (marker.connectorId && marker.connectorId !== args.routedConnectorId) return null;
    const saved = await testProfileBase(marker.connectorId ? args.connectorVoice : null, () =>
      currentInboundVoice(args.config.voiceConfig, args.config),
    );
    if (saved == null) return null;
    return await applyTestProfile(saved, marker.profile);
  } catch {
    return null;
  }
}
