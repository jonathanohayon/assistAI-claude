// M5: the RECEPTIONIST serves its STORED voice (agent_configs.voice_config),
// behind the server switch RECEPTION_STORED_VOICE. Pure, apart from the
// fail-open event sink.
//   - unset / anything but "on" = OFF (the default): every reader below
//     returns EXACTLY today's value (the legacy columns: servedInboundVoice /
//     the opener's voice + model columns) and runs no other code: the call
//     payload, the picker and the agent contract are byte-identical to
//     before M5; the opener too, except its speed, which is the call's
//     OpenAI speed on every path (receptionistOpenerVoice; 1 = unchanged);
//   - "on" (any case, trimmed): the account's voice is
//     readStoredVoice(row.voiceConfig) (the SAME reader as every other
//     stored voice), so the style an admin picked is finally served (its
//     preset words + speed factor, applied by the engine settings) and a column
//     that drifted from the stored voice no longer wins.
// What stays as today, switch on or off (VP, design note §4):
//   - the engine decision: the receptionist never passes its stored voice to
//     agentChoiceDecision (its connectorVoice stays null), so a stored
//     non-auto engine can never beat the product override, even with
//     VOX_ENGINE_CHOICE=on;
//   - the language fallback: receptionistVoiceOnFallback (the caller's
//     inboundFallbackRemap), never the connector helpers;
//   - the call's language: the primary_language column.
// FAIL-OPEN:
//   - stored NULL / unreadable / a v2 that fails to parse → today's columns;
//     "unreadable" raises the reader's own voice_contract_fallback event;
//   - a throw anywhere in the stored branch → today's columns + ONE admin-only
//     event per account per UTC day (RECEPTION_STORED_FAILED_EVENT), never a
//     failed config.
// ONE switch reader (receptionStoredVoiceEnabled), read at REQUEST time (never
// captured at module load), the way VOX_ENGINE_CHOICE is read
// (lib/voice/engine-choice-switch.ts). Every reader of the receptionist's
// voice goes through this file: the call (lib/voice/inbound-call-voice.ts
// inboundTodayVoice), hence the picker and the agent-state dry run; the
// agent contract (lib/agent/adapters.ts agentFromReceptionist); the opener
// audio (app/api/agent/greeting-audio/route.ts, lib/greeting-warm.ts).

import type { OpenerStyle } from "@/lib/greeting-opener";
import type { InboundVoiceColumns } from "@/lib/voice/adapters";
import { DEFAULT_VOICE_STYLE, VOICE_STYLE_PRESETS, type Voice } from "@/lib/voice/contract";
import { servedCallSpeedOpenai } from "@/lib/voice/engine";
import { VOICE_PACES, type VoicePace } from "@/lib/voice/public";
import { readStoredVoice, storedVoiceRow, type StoredVoiceRead, type StoredVoiceRow } from "@/lib/voice/read";
import { servedInboundVoice } from "@/lib/voice/serve";
import { withoutGptLiveModel } from "@/lib/gpt-live";
import { servedOpenaiModel } from "@/lib/openai-latest-model";

export const RECEPTION_STORED_FAILED_EVENT = "voice_contract_reception_stored_failed";

/** The reader's fixed label (the voice_contract_fallback event's `where`). */
export const RECEPTION_STORED_WHERE = "reception_call";

/** THE switch reader. Zero side effects. */
export function receptionStoredVoiceEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.RECEPTION_STORED_VOICE ?? "").trim().toLowerCase() === "on";
}

/** What the stored read needs of the agent_configs row: the stored voice and the row's identity. */
export type ReceptionStoredRow = { voiceConfig?: unknown; id?: unknown; userId?: unknown };

/** The receptionist's row as the call sees it: the legacy columns + the stored voice. */
export type ReceptionVoiceRow = InboundVoiceColumns & ReceptionStoredRow;

/** The stored read, held here so a test can make it throw (the fail-open path). */
export const receptionStoredHooks = {
  read: (raw: unknown, row: StoredVoiceRow): StoredVoiceRead => readStoredVoice(raw, RECEPTION_STORED_WHERE, row),
};

/** The class of a thrown value, never its message (it may carry data). */
function errorClass(e: unknown): string {
  return e instanceof Error ? e.constructor?.name || "Error" : typeof e;
}

/** Default failure sink: the deduped admin-only event (one per account per UTC day). */
let failureSink: (userId: string | null, error: string) => void = (userId, error) => {
  void (async () => {
    try {
      const { recordDailyAdminEvent } = await import("@/lib/voice/unknown-model-event");
      await recordDailyAdminEvent({
        event: RECEPTION_STORED_FAILED_EVENT,
        key: (day) => `reception_stored_failed:${userId ?? "unknown"}:${day}`,
        message: "Reading the receptionist's stored voice failed; the call used the legacy voice columns.",
        metadata: { error },
        userId,
      });
    } catch {
      // Fail-open: the event never changes nor fails the caller.
    }
  })();
};

/** Tests: replace the failure sink; returns the function that restores the previous one. */
export function setReceptionStoredFailureSink(next: (userId: string | null, error: string) => void): () => void {
  const prev = failureSink;
  failureSink = next;
  return () => {
    failureSink = prev;
  };
}

/**
 * The receptionist's STORED voice when the switch is on and it reads; null =
 * switch off, nothing stored, unreadable, or a throw (then one admin event).
 * Never throws.
 */
export function receptionStoredVoice(row: ReceptionStoredRow, env: Record<string, string | undefined> = process.env): Voice | null {
  if (!receptionStoredVoiceEnabled(env)) return null;
  try {
    return receptionStoredHooks.read(row.voiceConfig, storedVoiceRow("agent_config", row)).v1;
  } catch (e) {
    try {
      failureSink(typeof row.userId === "string" && row.userId ? row.userId : null, errorClass(e));
    } catch {
      // A failing sink never reaches the call.
    }
    return null;
  }
}

/**
 * The voice the receptionist's call is built from (step 1 of
 * lib/voice/inbound-call-voice.ts), the model filled like today's
 * (servedInboundVoice): the stored voice (switch on, readable), else today's
 * columns, exactly.
 */
export function receptionistServedVoice(row: ReceptionVoiceRow, defaultModel: string, env: Record<string, string | undefined> = process.env): Voice {
  return servedFrom(row, receptionStoredVoice(row, env), defaultModel);
}

/** receptionistServedVoice on a stored read already done (one read, one possible event). */
function servedFrom(row: ReceptionVoiceRow, stored: Voice | null, defaultModel: string): Voice {
  // A GPT-Live model id (stored voice or column) is never sent to OpenAI: the default model instead.
  if (!stored) return withDefaultModel(servedInboundVoice(row, defaultModel), defaultModel);
  return withDefaultModel({ ...stored, advanced: { ...stored.advanced, model: stored.advanced.model ?? defaultModel } }, defaultModel);
}

/** `v` with `defaultModel` in place of a GPT-Live model id (the same object otherwise). */
function withDefaultModel(v: Voice, defaultModel: string): Voice {
  const w = withoutGptLiveModel(v);
  return w === v ? v : { ...w, advanced: { ...w.advanced, model: defaultModel } };
}

/**
 * The voice id the pre-rendered opener is keyed, rendered and played on: the
 * voice the receptionist's call speaks before any engine move. Switch off (or
 * nothing stored / unreadable / a throw) → the `voice` column, verbatim; on and
 * a readable stored voice → its voiceId. THE one derivation, read by
 * lib/opener-engine.ts openerPlayable and receptionistOpenerVoice below (the
 * cache keys): no caller passes an opener voice.
 */
export function receptionistOpenerVoiceId<V extends string | null>(row: ReceptionStoredRow & { voice: V }, env: Record<string, string | undefined> = process.env): string | V {
  return receptionStoredVoice(row, env)?.voiceId ?? row.voice;
}

/**
 * The (voice, model, style, speed) the pre-rendered opener is spoken with:
 *   - switch off (or nothing stored / unreadable / a throw) → today's voice
 *     column verbatim, the model column AS SERVED (servedOpenaiModel), style
 *     null (the neutral opener);
 *   - switch on, a readable stored voice → ITS voice id (the one the call
 *     serves) and its model, else the model column, AS SERVED;
 *   - and its style is NOT warm → the call's OpenAI preset line (the opener
 *     renders on OpenAI). Warm → style null (the neutral opener).
 * `speed`, on EVERY path (off included): the speed the OpenAI call speaks
 * (lib/voice/engine.ts servedCallSpeedOpenai on the voice the call is built
 * from, receptionistServedVoice): the worker's own mapOpenAI, the pace factor
 * and the clamp included. A styled opener carries the same value in
 * style.speed. 1 = a neutral opener byte-identical to today's (key + render).
 */
export function receptionistOpenerVoice(
  row: ReceptionVoiceRow & { voice: string; model: string },
  env: Record<string, string | undefined> = process.env,
): { voice: string; model: string; style: OpenerStyle; speed: number } {
  const stored = receptionStoredVoice(row, env);
  const speed = openerSpeedOf(row, stored);
  // The model the CALL is served (lib/openai-latest-model.ts servedOpenaiModel:
  // the default / a listed retiring id → the latest offered), never the raw
  // stored id: the opener can't drift from the call. The cache key has no model.
  if (!stored) return { voice: receptionistOpenerVoiceId(row, env), model: servedOpenaiModel(row.model), style: null, speed };
  const model = servedOpenaiModel(stored.advanced.model ?? row.model);
  const tone = openerToneOf(stored, row);
  return { voice: stored.voiceId, model, style: tone === null ? null : { tone, speed }, speed };
}

/**
 * The call's OpenAI speed: as stored (`stored`, = receptionistOpenerVoice's
 * `speed`, the same function), and at each pace the slider can pick
 * (`byPace`: a picked pace clears a kept custom speed, as the form does,
 * components/bricks/voice/voice-client.ts mergeClientVoice). Read by the
 * « Écouter » preview (lib/voice/choice-load.ts). One stored read.
 */
export function receptionistCallSpeeds(
  row: ReceptionVoiceRow & { model: string },
  env: Record<string, string | undefined> = process.env,
): { stored: number; byPace: Record<VoicePace, number> } {
  const stored = receptionStoredVoice(row, env);
  const byPace = Object.fromEntries(VOICE_PACES.map((p) => [p, openerSpeedOf(row, stored, p)])) as Record<VoicePace, number>;
  return { stored: openerSpeedOf(row, stored), byPace };
}

/**
 * The call's OpenAI speed for the opener (`pace` absent) or at a picked pace.
 * Never throws: a throw → 1 (today's neutral opener, unchanged) + the failure
 * event.
 */
function openerSpeedOf(row: ReceptionVoiceRow & { model: string }, stored: Voice | null, pace?: VoicePace): number {
  try {
    const v = servedFrom(row, stored, row.model);
    return servedCallSpeedOpenai(pace ? { ...v, pace, advanced: { ...v.advanced, speed: null } } : v);
  } catch (e) {
    reportFailure(row, e);
    return 1;
  }
}

/** The opener's style words of a stored voice; null for warm. Never throws (a throw → neutral + the failure event). */
function openerToneOf(stored: Voice, row: ReceptionStoredRow): string | null {
  if (stored.style === DEFAULT_VOICE_STYLE) return null;
  try {
    return VOICE_STYLE_PRESETS[stored.style].openai.instruction;
  } catch (e) {
    reportFailure(row, e);
    return null;
  }
}

function reportFailure(row: ReceptionStoredRow, e: unknown): void {
  try {
    failureSink(typeof row.userId === "string" && row.userId ? row.userId : null, errorClass(e));
  } catch {
    // A failing sink never reaches the call.
  }
}
