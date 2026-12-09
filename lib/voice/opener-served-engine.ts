// M5 (VP 09/12): the STYLED opener is served ONLY when the call is served on
// OpenAI, decided by the SAME served-engine resolution as the call (the
// account's engine, the product override, the ENGINE × LANGUAGE guard):
// lib/voice/choice-load.ts callVoiceForChoice → inboundCallVoice, the
// composition the call path's equivalence tests tie to the call. A Grok /
// Gemini-served account with a non-warm style gets the NEUTRAL opener (today's
// key, never a styled render); a Grok account falling back to OpenAI for its
// language is OpenAI-served → styled.
// Only consulted when the opener WOULD be styled (switch on + a non-warm
// stored style): the neutral path (switch off included) runs no extra read.
// FAIL-OPEN: the engine unknown (the decision threw: callVoiceForChoice → null,
// its own deduped alert) or any throw here → the neutral opener.

import type { OpenerStyle } from "@/lib/greeting-opener";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { callVoiceForChoice, type ChoiceAccountRow } from "@/lib/voice/choice-load";
import { voiceEngineOf } from "@/lib/voice/choice";
import { receptionistOpenerVoice } from "@/lib/voice/reception-stored-voice";

/** The engine the account's receptionist calls are served on (null = unknown), held here so tests can fake it. */
export const openerEngineHooks = {
  served: async (row: ChoiceAccountRow): Promise<RealtimeProvider | null> => {
    const v = await callVoiceForChoice(row, null);
    return v ? voiceEngineOf(v) : null;
  },
};

/** The opener (voice, model, style) of a call: receptionistOpenerVoice, its style kept only on an OpenAI-served call. */
export async function openerForCall(
  row: ChoiceAccountRow & { voice: string; model: string },
  env: Record<string, string | undefined> = process.env,
): Promise<{ voice: string; model: string; style: OpenerStyle }> {
  const opener = receptionistOpenerVoice(row, env);
  if (!opener.style) return opener;
  try {
    return (await openerEngineHooks.served(row)) === "openai" ? opener : { ...opener, style: null };
  } catch {
    return { ...opener, style: null };
  }
}
