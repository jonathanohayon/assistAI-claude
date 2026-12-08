// M3, decision 5 (VP 08/12), BEHIND VOX_ENGINE_CHOICE: an agent's EXPLICIT
// engine choice (its stored voice's engine ≠ "auto") beats the per-product
// admin engine override (lib/engine-override.ts / lib/voice/override-voice.ts):
// agent choice > product override > account > default.
//   - switch unset / off → the decision is returned AS IS (no other code runs:
//     today's call, byte for byte);
//   - switch on, an agent that made NO explicit choice (no connector voice, or
//     engine "auto") → the decision as is (the switch alone changes no call);
//   - switch on, an explicit agent, an override that applies → apply false
//     (step 1's voice, on the agent's engine, is served; the ENGINE × LANGUAGE
//     guard still runs after: calls keep the safety fallback, VP (a));
//   - FAIL-OPEN: a throw inside the precedence → TODAY's decision + ONE
//     admin-only event per account per UTC day (voice_contract_precedence_failed,
//     admin-only by its prefix), never a failed config.
// ONE function for the call path (lib/agent/session-config/inbound.ts) and the
// picker / « Voix et style » composition (lib/voice/inbound-call-voice.ts
// inboundCallVoice): the screen shows the engine the calls run on.

import type { Voice } from "@/lib/voice/contract";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";

export const PRECEDENCE_FAILED_EVENT = "voice_contract_precedence_failed";

/** The rule, held here so a test can make it throw (the fail-open path). */
export const precedenceHooks = {
  /** Does this connector voice carry an explicit engine choice? */
  explicitChoice: (connectorVoice: Voice | null): boolean => !!connectorVoice && connectorVoice.engine !== "auto",
};

/** Tests: the failure sink (default: the deduped admin-only event). */
let failureSink: (userId: string, error: string) => void = (userId, error) => {
  void (async () => {
    try {
      const { recordDailyAdminEvent } = await import("@/lib/voice/unknown-model-event");
      await recordDailyAdminEvent({
        event: PRECEDENCE_FAILED_EVENT,
        key: (day) => `precedence_failed:${userId}:${day}`,
        message: "The agent engine choice precedence failed; the call used today's engine resolution.",
        metadata: { error },
        userId,
      });
    } catch {
      // Fail-open.
    }
  })();
};

export function setPrecedenceFailureSink(next: (userId: string, error: string) => void): () => void {
  const prev = failureSink;
  failureSink = next;
  return () => {
    failureSink = prev;
  };
}

/**
 * The override decision once the agent's explicit choice is applied (see the
 * header). `connectorVoice` = the routed connector's voice the call serves
 * (a microphone test's draft in its place); null = none.
 */
export function agentChoiceDecision<D extends { apply: boolean }>(
  decision: D,
  connectorVoice: Voice | null,
  userId: string,
  env: Record<string, string | undefined> = process.env,
): D {
  if (!voxEngineChoiceEnabled(env)) return decision;
  try {
    if (!precedenceHooks.explicitChoice(connectorVoice)) return decision;
    return decision.apply ? { ...decision, apply: false } : decision;
  } catch (e) {
    try {
      failureSink(userId, e instanceof Error ? e.constructor?.name || "Error" : typeof e);
    } catch {
      // A failing sink never reaches the call.
    }
    return decision;
  }
}
