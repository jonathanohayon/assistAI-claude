// Is the pre-rendered opener playable on a call? Server-only.
//
// The opener (lib/greeting-render.ts) is OpenAI audio in the account's OpenAI
// voice. A call served on Gemini / Grok that plays it speaks in TWO voices
// (the opener, then the engine's own). So the opener is served
// (GET /api/agent/greeting-audio) and rendered (lib/greeting-warm.ts) ONLY
// when the call is OPENAI-SERVED.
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
// decision throws, callVoiceForChoice raises its deduplicated alert worded
// for the opener, under the picker's SAME key (voiceChoiceEngineFailedAlertKey:
// one per account per day, whichever reader threw); the route read here
// alerts nothing (the call itself does).

import { resolveCallRouteSafely, type ResolvedCallRoute } from "@/lib/connectors/route-load";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { renderOpenerAudio, type RenderOptions, type RenderResult } from "@/lib/greeting-render";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { voiceEngineOf } from "@/lib/voice/choice";
import { callVoiceForChoice, type ChoiceAccountRow } from "@/lib/voice/choice-load";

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

/**
 * The engine the call is served on, through the call path's pipeline.
 * `phone` = the dialed number (its connector's voice when it routes to one);
 * null = the account's receptionist (the warm after a save). null = the
 * decision threw (the caller plays / renders nothing).
 */
export async function openerServedEngine(args: {
  config: OpenerAccountConfig;
  accountIsAdmin: boolean;
  phone: string | null;
}): Promise<RealtimeProvider | null> {
  const { config } = args;
  try {
    const route: ResolvedCallRoute = args.phone
      ? await openerDeps.route({
          accountId: config.userId,
          phone: args.phone,
          switchOn: clientAgentEnabled(clientAgentMode(), args.accountIsAdmin),
          toolsConfig: config.toolsConfig,
        })
      : { kind: "legacy" };
    const connector = route.kind === "connector" && route.serving.voice ? route.serving : null;
    // null = the decision threw (callVoiceForChoice's fail-open + its alert).
    const served = await callVoiceForChoice(config, connector?.voice ?? null, connector?.voiceV2 ?? null, "opener");
    return served ? voiceEngineOf(served) : null;
  } catch (e) {
    console.warn(`[opener] served engine decision failed (${errorClass(e)}); no opener`);
    return null;
  }
}

/** THE shared helper: true only when the call is OpenAI-served (the opener's own engine). */
export async function openerPlayable(args: Parameters<typeof openerServedEngine>[0]): Promise<boolean> {
  return (await openerServedEngine(args)) === "openai";
}
