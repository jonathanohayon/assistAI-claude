// Is the pre-rendered opener playable on a call? Server-only.
//
// The opener (lib/greeting-render.ts) is OpenAI audio in the account's OpenAI
// voice. A call served on Gemini / Grok that plays it speaks in TWO voices
// (the opener, then the engine's own). So the opener is served
// (GET /api/agent/greeting-audio) and rendered (lib/greeting-warm.ts) ONLY
// when the call is OPENAI-SERVED and speaks the very voice the opener was
// rendered in (the agent_configs.voice column): one voice per call, always.
//
// "Served" is decided by the call path's OWN pipeline, never a second copy of
// the rule: lib/voice/choice-load.ts callVoiceForChoice → inboundCallVoice
// (lib/voice/inbound-call-voice.ts: the account's engine, a connector's voice,
// the admin engine override, the agent's explicit engine, the ENGINE x
// LANGUAGE guard), the same composition the voice picker and
// lib/agent/session-config/inbound.ts run. For a dialed number, the
// connector route is read as the call reads it (resolveCallRouteSafely, the
// same CLIENT_AGENT switch).
//
// FAIL-CLOSED for the opener: any throw → null → no opener. No opener is
// always safe: the worker then speaks the model's greeting. When the engine
// decision throws, callVoiceForChoice raises its state-based alert worded
// for the opener, under the picker's SAME key and state
// (lib/voice/choice-engine-alert.ts: one « failed » per account, a daily
// reminder, one « OK again », whichever reader threw); the route read here
// alerts nothing (the call itself does).

import { inboundCallLanguages } from "@/lib/agent/inbound-served-engine";
import { isLeadAgentCall, leadAgentGreeting } from "@/lib/agent/lead-agent";
import { resolveCallRouteSafely, type ResolvedCallRoute } from "@/lib/connectors/route-load";
import { gptLiveServeDecision } from "@/lib/gpt-live";
import { gptLiveServed } from "@/lib/gpt-live-switch";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { renderOpenerAudio, type RenderOptions, type RenderResult } from "@/lib/greeting-render";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { voiceEngineOf } from "@/lib/voice/choice";
import type { Voice } from "@/lib/voice/contract";
import { callVoiceForChoice, type ChoiceAccountRow } from "@/lib/voice/choice-load";
import { receptionistOpenerVoiceId } from "@/lib/voice/reception-stored-voice";

/** The account row the opener is decided from (a full agent_configs row). */
export type OpenerAccountConfig = ChoiceAccountRow & { toolsConfig: unknown };

/**
 * The route read and the render; tests replace members (restore them after).
 * The engine decision's own seam is choiceEngineDeps (lib/voice/choice-load.ts).
 */
export const openerDeps: {
  route: (args: { accountId: string; phone: string; switchOn: boolean; toolsConfig: unknown }) => Promise<ResolvedCallRoute>;
  render: (opts: RenderOptions) => Promise<RenderResult>;
} = {
  route: (args) => resolveCallRouteSafely({ ...args, alert: async () => false }),
  render: (opts) => renderOpenerAudio(opts),
};

/** The class of a thrown value, never its message (it may carry data). */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

/** The route of the dialed number, read as the call reads it; no number = the account's receptionist. */
async function openerRoute(args: { config: OpenerAccountConfig; accountIsAdmin: boolean; phone: string | null }): Promise<ResolvedCallRoute> {
  if (!args.phone) return { kind: "legacy" };
  return openerDeps.route({
    accountId: args.config.userId,
    phone: args.phone,
    switchOn: clientAgentEnabled(clientAgentMode(), args.accountIsAdmin),
    toolsConfig: args.config.toolsConfig,
  });
}

/**
 * The greeting and language of a call answered for a vox customer's agent in
 * "lead" mode, the ones its session is served (lib/agent/lead-agent.ts).
 * "account" = any other call: the account's own greeting. null = the route
 * could not be read: no opener, the model greets.
 */
export async function openerLeadGreeting(args: {
  config: OpenerAccountConfig & Parameters<typeof inboundCallLanguages>[0];
  accountIsAdmin: boolean;
  /** users.site of the account. */
  accountSite: string;
  phone: string;
}): Promise<{ text: string; language: string } | "account" | null> {
  // Only a vox account has such a call: any other site reads no route here, as before.
  if (args.accountSite !== "vox") return "account";
  try {
    const route = await openerRoute(args);
    if (!isLeadAgentCall({ id: args.config.userId, site: args.accountSite }, route)) return "account";
    const voiceV2 = route.kind === "connector" && route.serving.voice ? (route.serving.voiceV2 ?? null) : null;
    const { language } = inboundCallLanguages(args.config, voiceV2).callLanguage;
    return { text: leadAgentGreeting(language), language };
  } catch (e) {
    console.warn(`[opener] route read failed (${errorClass(e)}); no opener`);
    return null;
  }
}

/**
 * The voice the call is served (its engine included), through the call
 * path's pipeline. `phone` = the dialed number (its connector's voice when it
 * routes to one); null = the account's receptionist (the warm after a save).
 * null = the decision threw (the caller plays / renders nothing).
 */
export async function openerServedVoice(args: {
  config: OpenerAccountConfig;
  accountIsAdmin: boolean;
  phone: string | null;
}): Promise<Voice | null> {
  const { config } = args;
  try {
    const route = await openerRoute(args);
    const connector = route.kind === "connector" && route.serving.voice ? route.serving : null;
    // null = the decision threw (callVoiceForChoice's fail-open + its alert).
    return await callVoiceForChoice(config, connector?.voice ?? null, connector?.voiceV2 ?? null, "opener");
  } catch (e) {
    console.warn(`[opener] served engine decision failed (${errorClass(e)}); no opener`);
    return null;
  }
}

/** The engine the call is served on; null = the decision threw. */
export async function openerServedEngine(args: Parameters<typeof openerServedVoice>[0]): Promise<RealtimeProvider | null> {
  const served = await openerServedVoice(args);
  return served ? voiceEngineOf(served) : null;
}

/**
 * THE shared helper (VP rule: never play an opener that wasn't rendered in
 * the voice the call will speak): true only when the call is OpenAI-served
 * AND its served voice is the one the opener is keyed and rendered on, the
 * agent_configs.voice column (GET /api/agent/greeting-audio, greeting-warm).
 * Any other case → false: the model greets in the call's own voice.
 * M5: "the opener's voice" is DERIVED here, from the same stored read the call
 * uses (lib/voice/reception-stored-voice.ts receptionistOpenerVoiceId):
 * RECEPTION_STORED_VOICE off → the column, exactly as before; on → the stored
 * voice id (the voice the call speaks). No caller passes it.
 */
export async function openerPlayable(args: Parameters<typeof openerServedVoice>[0]): Promise<boolean> {
  const served = await openerServedVoice(args);
  return !!served && voiceEngineOf(served) === "openai" && served.voiceId === receptionistOpenerVoiceId(args.config);
}

/**
 * For the settings: do this account's own calls play the recorded greeting
 * (so end on its question, lib/opening-question.ts)? openerPlayable, minus
 * GPT-Live: that call is an OpenAI one to the voice layer, but the worker
 * plays the recording on OpenAI alone (its src/opener-gate.ts). Not in
 * openerPlayable: a GPT-Live call that falls back to OpenAI does play it.
 * No engine name leaves here. Any doubt → false. A call before the recording
 * is ready (just after a save) is still greeted live. Never throws.
 */
export async function playsRecordedGreeting(config: OpenerAccountConfig & Parameters<typeof inboundCallLanguages>[0]): Promise<boolean> {
  try {
    const { language } = inboundCallLanguages(config, null).callLanguage;
    const live = gptLiveServed() && gptLiveServeDecision({ stored: config.realtimeProvider, connectorEngine: null, route: "account", servedEngine: "openai", language }).live;
    // accountIsAdmin only matters for a dialed number's route.
    return !live && (await openerPlayable({ config, accountIsAdmin: false, phone: null }));
  } catch (e) {
    console.warn(`[opener] recorded greeting not decided (${errorClass(e)}); shown as live`);
    return false;
  }
}
