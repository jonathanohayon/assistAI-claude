// The stored contracts of a receptionist (agent_configs.voice_config and
// persona_config), refreshed from the merged columns of a legacy-column
// write. Pure: the routes do the I/O and spread the result into their own
// single update. The helper pair is the dashboard's and admin config's own:
//   voice   → lib/voice/route-writes.ts inboundLegacyVoiceUpdates (style kept,
//             a stored v2 voice mirrors the columns, its v2 keys kept:
//             lib/voice/reception-v2-write.ts; an engine switch carried);
//   persona → lib/persona/store.ts inboundPersonaAfterLegacy (an "auto"
//             greeting's sentence and spoken `languages` kept).
// Every agent_configs write touching a voice or persona column goes through
// this pair (guard: scripts/tests/agent-config-contract-writes.test.ts).

import type { InboundPersonaColumns } from "@/lib/persona/adapters";
import { inboundPersonaAfterLegacy, withoutKeptSentence } from "@/lib/persona/store";
import type { InboundVoiceColumns } from "@/lib/voice/adapters";
import { inboundLegacyVoiceUpdates } from "@/lib/voice/route-writes";

export type ContractRow = InboundVoiceColumns & InboundPersonaColumns & { voiceConfig: unknown; personaConfig: unknown; model: string };
export type ContractColumnUpdates = Partial<InboundVoiceColumns & InboundPersonaColumns>;

/**
 * The voice_config / persona_config (and, on an engine switch, voice columns) to write with `updates`.
 * `reset`: a reset to the defaults, so no previous sentence stays kept behind « Automatique ».
 */
export function inboundContractRefresh(row: ContractRow, updates: ContractColumnUpdates, reset = false): Record<string, unknown> {
  const persona = inboundPersonaAfterLegacy(row, updates);
  return {
    ...inboundLegacyVoiceUpdates(row, updates),
    personaConfig: reset ? withoutKeptSentence(persona) : persona,
  };
}
