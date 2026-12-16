// The OUTBOUND agent editor's site adapter for the ONE voice module (app/[locale]/dashboard/campaigns/agents/
// agent-editor.tsx). Same data as reception (the agent's ClientVoice, components/bricks/voice/voice-client.ts) and the
// same save path (receptionApply → mergeClientVoice; agents-workspace sends withVoiceConfig(draft,
// LEGACY_OUTBOUND_VOICE_FIELDS, voicePatch(voiceBase, voice)), unchanged), so it reuses ./reception.ts and only states
// what VoiceBrick got on THIS surface:
//   - showPace: absent → false (the outbound call reads the legacy speed column, so no pace control, and its save
//     never touches that speed);
//   - liveTestLink only for a SAVED agent ({ targetId: "agent-live-test" }, LiveTestPanelLK with agentId={draft.id}):
//     the module's test card over the same transport (reception-test.ts, POST /api/live-test/token with {agentId});
//     a new agent had neither link nor panel → no card;
//   - isAdmin / asUserId / primaryLanguage: passed through as before (developer mode = useDeveloperMode(asUserId)).
import { receptionCapabilities, type ReceptionSurface } from "./reception";

/** VoiceBrick's props on the outbound editor, as data: the agent id is the saved agent's (undefined = new agent). */
export function outboundAgentSurface(agentId: string | null | undefined): ReceptionSurface {
  return agentId ? { showPace: false, micTest: true, agentId } : { showPace: false, micTest: false };
}

/** The capabilities on the outbound editor: TODAY's VoiceBrick gating there (reception's rules, no pace). */
export function outboundAgentCapabilities(input: { isAdmin: boolean; developerMode: boolean; agentId: string | null | undefined }) {
  const s = outboundAgentSurface(input.agentId);
  return receptionCapabilities({ isAdmin: input.isAdmin, developerMode: input.developerMode, showPace: s.showPace, micTest: s.micTest });
}
