// The call config side of the vox microphone test (M4): the effective voice
// the worker gets for a `voiceTest` session, through THE shared tenant voice
// edit (lib/live-test/voice-test-profile.ts testVoiceEdit → lib/voice/
// voice-edit.ts), with the same inputs as the token route and the save.
// SERVER-ONLY, FAIL-SAFE: never throws, never rejects, never writes;
// null = serve the SAVED voice unchanged.

import { testVoiceEdit, type AppliedTestProfile, type TestEditDeps, type VoiceTestMarker } from "@/lib/live-test/voice-test-profile";

/** The reads, injected (production: lib/live-test/voice-test-edit-deps.ts). */
export type VoiceTestCallDeps = TestEditDeps & {
  /** The connector's stored voice_config (a non-deleted row of userId), null = none. */
  connector(userId: string, connectorId: string): Promise<{ voiceConfig: unknown } | null>;
};

let liveDeps: Promise<VoiceTestCallDeps> | null = null;
const loadLiveDeps = () => (liveDeps ??= import("@/lib/live-test/voice-test-edit-deps").then((m) => m.voiceTestCallDbDeps));

export async function voiceTestVoiceSafely(args: {
  marker: VoiceTestMarker;
  userId: string;
  /** The connector the call was routed to (null: none). */
  routedConnectorId: string | null;
  deps?: VoiceTestCallDeps;
}): Promise<AppliedTestProfile | null> {
  try {
    const { marker } = args;
    // No connectorId, or one that is not the routed connector (another
    // account's, a deleted or disabled one): the override is ignored, the
    // saved voice served. An ACCOUNT voice is never edited by a tenant.
    if (!marker.connectorId || marker.connectorId !== args.routedConnectorId) return null;
    const deps = args.deps ?? (await loadLiveDeps());
    const row = await deps.connector(args.userId, marker.connectorId);
    if (!row) return null;
    const r = await testVoiceEdit(args.userId, marker.connectorId, row.voiceConfig, marker.profile, deps);
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}
