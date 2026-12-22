// The one-request save of a vox agent and its voice: the wire contract.
// CLIENT-SAFE (types and constants only, no server import): the vox agent
// page's save bar imports it. The server: lib/connectors/agent-save.ts,
// behind PATCH /api/vox/connectors/[id]/save.
//
// Request body: { agent, voice? }
//   agent  REQUIRED: today's connector PATCH body, unchanged
//          (PATCH /api/dashboard/connectors/[id]: { name?, avatar?, url?, mode?,
//          voiceConfig?, enabled?, rotateSecret?, acknowledgeLegacyConversion? });
//          {} = no change to the agent.
//   voice  OPTIONAL: today's voice PATCH body, unchanged
//          (PATCH /api/vox/connectors/[id]/voice: { profile, engineTag, ifMatch, engineOption? }).
//          ABSENT = the voice section is untouched: send it ONLY when edited.
//          With `voice`, `agent.voiceConfig` is refused (400 invalid_body,
//          fields ["voiceConfig"]): the voice is saved by `voice` only.
//
// Answers:
//   200 today's connector PATCH 200 body ({ connector, page, generatedSecret?,
//       legacyConvertedId? }) + `view` (today's voice PATCH 200 view) when `voice` was sent.
//   409 { error: "stale", view, sentenceKey } a voice changed elsewhere: the
//       WHOLE save refused, nothing written; `view` = the saved state;
//       sentenceKey = the vox sentence (namespace "Vox").
//   Any other refusal: today's status + body of the part that refused (the
//   agent's first, then the voice's); nothing written.
import type { BrowserVoiceView, OwnerVoiceSettings } from "@/lib/voice/connector-voice-view";

import type { ConnectorMode, ConnectorsPageView, ConnectorView } from "./types";

/** The connector PATCH body (today's PATCH /api/dashboard/connectors/[id]). */
export type AgentPatchBody = {
  name?: string;
  avatar?: string | null;
  url?: string;
  mode?: ConnectorMode;
  voiceConfig?: Record<string, unknown> | null;
  enabled?: boolean;
  rotateSecret?: boolean;
  acknowledgeLegacyConversion?: boolean;
};

/**
 * The voice PATCH body (today's PATCH /api/vox/connectors/[id]/voice). `profile`
 * carries ONLY the edited keys: the tenant keys and the owner keys
 * (OwnerVoiceSettings, the same shape the view's `profile` carries); an absent
 * key is unchanged.
 */
export type AgentVoicePatchBody = {
  profile: { voiceId?: string; style?: unknown; language?: unknown } & OwnerVoiceSettings;
  engineTag: string;
  ifMatch: string;
  engineOption?: string;
};

export type AgentSaveRequest = { agent: AgentPatchBody; voice?: AgentVoicePatchBody };

/** The 200: the connector PATCH's body, plus the voice's fresh view when `voice` was sent. */
export type AgentSaveResponse = {
  connector: ConnectorView | null;
  page: ConnectorsPageView | null;
  generatedSecret?: string;
  legacyConvertedId?: string;
  view?: BrowserVoiceView;
};

/** The sentence a stale voice 409 carries (Vox namespace): « changed elsewhere ». */
export const AGENT_SAVE_STALE_SENTENCE_KEY = "account.voiceStyle.errors.stale";

export type AgentSaveStale = { error: "stale"; view: BrowserVoiceView; sentenceKey: typeof AGENT_SAVE_STALE_SENTENCE_KEY };

/** The route of one agent's one-request save. */
export function agentSavePath(connectorId: string): string {
  return `/api/vox/connectors/${encodeURIComponent(connectorId)}/save`;
}
