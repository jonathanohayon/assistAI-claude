// Production reads of the microphone test's voice edit: the SAVE's own
// (lib/voice/connector-voice-deps.ts connectorVoiceDbDeps), so the mint, the
// call config and the save resolve the engine, the saved voice and the
// opened styles the same way. SERVER-ONLY.

import type { VoiceTestCallDeps } from "@/lib/live-test/voice-test-call";
import type { TestEditDeps } from "@/lib/live-test/voice-test-profile";
import { connectorVoiceDbDeps } from "@/lib/voice/connector-voice-deps";
import { connectorVoiceViewDeps, loadConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { getStyleOpened } from "@/lib/voice/style-opened";

export const testEditDbDeps: TestEditDeps = {
  // The save's view, without the tones it would show (the test asks the switch itself, only for a draft tone).
  view: (userId, connectorId, opened) => loadConnectorVoiceView(userId, connectorId, "tenant", { ...connectorVoiceViewDeps, opened: () => opened, tones: async () => [] }),
  accountVoice: (userId) => connectorVoiceDbDeps.accountVoice(userId),
  opened: () => getStyleOpened(),
};

export const voiceTestCallDbDeps: VoiceTestCallDeps = {
  ...testEditDbDeps,
  connector: (userId, connectorId) => connectorVoiceDbDeps.connector(userId, connectorId),
};
