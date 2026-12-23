// The call config side of the vox microphone test (M4): the effective voice
// the worker gets for a `voiceTest` session, through THE shared tenant voice
// edit (lib/live-test/voice-test-profile.ts testVoiceEdit → lib/voice/
// voice-edit.ts), with the same inputs as the token route and the save.
// SERVER-ONLY, FAIL-SAFE: never throws, never rejects, never writes;
// null = serve the SAVED voice unchanged.

import { testVoiceEdit, type AppliedTestProfile, type TestEditDeps, type VoiceTestMarker } from "@/lib/live-test/voice-test-profile";
import { voxOpenedTones } from "@/lib/voice/tones-switch";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";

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
  /** The account's own role, already loaded by the call config (the tones' switch then reads nothing). */
  ownerRole?: string | null;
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
    // The token route signs our id (it maps the browser's slug, lib/live-test/voice-test.ts);
    // a SLUG arriving here anyway (an old token, a stray path) is MAPPED to our id the same
    // way, never forwarded as is; an unknown value is refused by the shared edit (→ null:
    // the SAVED voice is served, never a silent engine default). Issue #666.
    const r = await testVoiceEdit(args.userId, marker.connectorId, row.voiceConfig, withWireVoiceId(marker.profile), {
      ...deps,
      tones: deps.tones ?? ((userId) => voxOpenedTones(userId, args.ownerRole)),
    });
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}

export type VoiceTestResolution = (args: Parameters<typeof voiceTestVoiceSafely>[0]) => Promise<AppliedTestProfile | null>;

/**
 * The session config's entry (lib/agent/session-config/inbound.ts): the
 * microphone test's voice for this session, FAIL-OPEN.
 *   - no marker (every non-test call) → null, and `resolve` is NEVER called:
 *     the config is today's, byte for byte;
 *   - a marker → `resolve` (unset = voiceTestVoiceSafely); a throw or a
 *     rejection → null: the SAVED voice is served, never a failed config.
 */
export async function inboundTestVoice(
  marker: VoiceTestMarker | null,
  args: Omit<Parameters<typeof voiceTestVoiceSafely>[0], "marker" | "deps">,
  resolve: VoiceTestResolution = voiceTestVoiceSafely,
): Promise<AppliedTestProfile | null> {
  if (!marker) return null;
  try {
    return await resolve({ ...args, marker });
  } catch {
    return null;
  }
}
