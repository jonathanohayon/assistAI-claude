// Is the pre-rendered opener playable on a call? Server-only.
//
// The opener (lib/greeting-render.ts) is OpenAI audio in the account's OpenAI
// voice. A call served on Gemini / Grok that plays it speaks in TWO voices
// (the opener, then the engine's own). So the opener is served
// (GET /api/agent/greeting-audio) and rendered (lib/greeting-warm.ts) ONLY
// when the call is OPENAI-SERVED.
//
// "Served" is decided by the call path's OWN pipeline, never a second copy of
// the rule: lib/voice/inbound-call-voice.ts inboundCallEngine (the account's
// engine, a connector's voice, the admin engine override, the agent's explicit
// engine, the ENGINE x LANGUAGE guard), fed by the same reads as
// lib/agent/session-config/inbound.ts (decideInboundEngine, getEngineLanguages,
// resolveCallRouteSafely with the same CLIENT_AGENT switch).
//
// FAIL-CLOSED for the opener: any throw → null → no opener. No opener is
// always safe: the worker then speaks the model's greeting. No alert here:
// the call itself (session-config) raises the decision / routing alerts; this
// read runs with silent sinks so a call never alerts twice.

import { decideInboundEngine, NO_ENGINE_ALERT } from "@/lib/engine-override-load";
import type { EngineForCall } from "@/lib/engine-override";
import type { EngineLanguages } from "@/lib/engine-languages";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { resolveCallRouteSafely, type ResolvedCallRoute } from "@/lib/connectors/route-load";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { renderOpenerAudio, type RenderOptions, type RenderResult } from "@/lib/greeting-render";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { inboundCallEngine, type InboundCallConfig } from "@/lib/voice/inbound-call-voice";

/** The account row the opener is decided from (a full agent_configs row works). */
export type OpenerAccountConfig = InboundCallConfig & { userId: string; toolsConfig: unknown };

/** The I/O of the decision and the render; tests replace members (restore them after). */
export const openerDeps: {
  decide: (userId: string, config: OpenerAccountConfig) => Promise<{ decision: EngineForCall }>;
  languages: () => Promise<EngineLanguages>;
  route: (args: { accountId: string; phone: string; switchOn: boolean; toolsConfig: unknown }) => Promise<ResolvedCallRoute>;
  render: (opts: RenderOptions) => Promise<RenderResult>;
} = {
  decide: (userId, config) => decideInboundEngine(userId, config, NO_ENGINE_ALERT),
  languages: () => getEngineLanguages(),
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
    const { decision } = await openerDeps.decide(config.userId, config);
    const languages = await openerDeps.languages();
    return inboundCallEngine({
      config,
      connectorVoice: connector?.voice ?? null,
      connectorVoiceV2: connector?.voiceV2 ?? null,
      decision,
      languages,
    });
  } catch (e) {
    console.warn(`[opener] served engine decision failed (${errorClass(e)}); no opener`);
    return null;
  }
}

/** True only when the call is OpenAI-served (the opener's own engine). */
export async function openerPlayable(args: Parameters<typeof openerServedEngine>[0]): Promise<boolean> {
  return (await openerServedEngine(args)) === "openai";
}
