// Server side of the tenant voice choice (V8c): the view plus the sample
// URLs, for GET/PUT /api/dashboard/config, the admin config and the
// server-rendered dashboard pages. Returns only tenant-safe data.
//
// THE ENGINE of the choice is the engine the calls REALLY run on: the
// account's engine, unless the admin engine override applies or the
// ENGINE × LANGUAGE guard (#486) moves the calls to a fallback engine (a
// Gemini / Grok account in Hebrew → OpenAI). It is computed by the call
// path's own pipeline (lib/voice/inbound-call-voice.ts inboundCallVoice:
// the same functions lib/agent/session-config/inbound.ts runs), so
// `current`, the options and every sampleUrl are that engine's.
// A save through the picker keeps the account's own engine semantics
// (resolveVoiceChoice on the account's engine, nothing about the fallback is
// stored); the read-time mapping then makes the fallback call speak the pick.
//
// FAIL-OPEN: the engine decision throwing → today's choice (the account's
// engine), plus ONE deduplicated admin alert per account per day.

import { decideInboundEngine, LIVE_ENGINE_ALERT, NO_ENGINE_ALERT, type EngineAlert } from "@/lib/engine-override-load";
import type { EngineForCall } from "@/lib/engine-override";
import type { EngineLanguages } from "@/lib/engine-languages";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { effectiveRealtimeProvider, type RealtimeProvider } from "@/lib/realtime-provider";
import { tenantVoiceChoice, voiceEngineOf, type TenantVoiceChoice } from "@/lib/voice/choice";
import type { Voice } from "@/lib/voice/contract";
import { inboundCallVoice, type InboundCallConfig } from "@/lib/voice/inbound-call-voice";
import type { VoiceV2 } from "@/lib/voice/read";
import { SAMPLE_LANGUAGES, sampleVisible, versionedSampleUrl, type SampleLanguage } from "@/lib/voice/samples";
import { sampleAllowed } from "@/lib/voice/sample-plans";
import { sampleRenderModel } from "@/lib/voice/sample-model";
import { availableSampleKeys } from "@/lib/voice/samples-store";
import { currentInboundVoice } from "@/lib/voice/store";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The account row a choice is built from (an agent_configs row). */
export type ChoiceAccountRow = InboundCallConfig & { userId: string; voiceConfig: unknown };

/** The alert ledger key of a failed engine decision for the picker: one per account per day. */
export function voiceChoiceEngineFailedAlertKey(userId: string): string {
  return `voice_choice_engine_failed:${userId}`;
}

/** The I/O of the picker's engine decision; tests replace members (restore them after). */
export const choiceEngineDeps: {
  decide: (userId: string, config: ChoiceAccountRow) => Promise<{ decision: EngineForCall }>;
  languages: () => Promise<EngineLanguages>;
  alert: EngineAlert;
} = {
  // The picker is not a call: an ignored override is alerted by the calls, never here.
  decide: (userId, config) => decideInboundEngine(userId, config, NO_ENGINE_ALERT),
  languages: () => getEngineLanguages(),
  alert: LIVE_ENGINE_ALERT,
};

/** The class of a thrown value, never its message (it may carry data). */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

/** Who asks for the served voice: its wording in the failure log + alert (the dedup key is shared). */
export type ServedVoiceReader = "voice picker" | "opener";

/** The failure wording per reader; "voice picker" is today's, byte for byte. */
function decisionFailedWording(reader: ServedVoiceReader, cls: string, userId: string): { log: string; subject: string; body: string } {
  if (reader === "opener") {
    return {
      log: `[opener] engine decision failed (${cls}); no pre-rendered opener`,
      subject: "Opener engine decision failed",
      body: `The engine decision of the opener threw (${cls}) for account ${userId}. Its calls get no pre-rendered opener (the model greets) until this is fixed.`,
    };
  }
  return {
    log: `[voice-choice] engine decision failed (${cls}); the choice shows the account's engine`,
    subject: "Voice picker engine decision failed",
    body: `The engine decision of the voice picker threw (${cls}) for account ${userId}. Its picker shows the account's engine until this is fixed.`,
  };
}

/**
 * The voice the account's inbound calls are served (`connectorVoice` = a
 * connector's stored voice, null = the receptionist's; `connectorVoiceV2` =
 * the same read as v2, whose preferred language is the call's), through the
 * call path's pipeline. null = the decision threw (fail-open: the caller shows
 * today's choice; ONE alert per account per day, the SAME key whichever
 * reader threw). `reader` only words the log + alert (default: the picker's).
 */
export async function callVoiceForChoice(
  row: ChoiceAccountRow,
  connectorVoice: Voice | null,
  connectorVoiceV2: VoiceV2 | null = null,
  reader: ServedVoiceReader = "voice picker",
): Promise<Voice | null> {
  try {
    const { decision } = await choiceEngineDeps.decide(row.userId, row);
    const languages = await choiceEngineDeps.languages();
    return inboundCallVoice({ config: row, connectorVoice, connectorVoiceV2, decision, languages }).voice;
  } catch (e) {
    const cls = errorClass(e);
    const w = decisionFailedWording(reader, cls, row.userId);
    console.warn(w.log);
    try {
      await choiceEngineDeps.alert({
        key: voiceChoiceEngineFailedAlertKey(row.userId),
        subject: w.subject,
        body: w.body,
        dedupMs: DAY_MS,
        severity: "warning",
      });
    } catch (alertErr) {
      console.warn(`[voice-choice] engine-failed alert failed (${errorClass(alertErr)})`);
    }
    return null;
  }
}

/**
 * The receptionist's (voice, engine) for the choice. PURE. The calls run on
 * the account's engine (or the decision failed: `served` null) → today's
 * exact choice (the stored voice on the account's engine, byte-identical);
 * on another engine (override / language fallback) → the served voice there.
 */
export function receptionistChoiceVoice(stored: Voice, accountEngine: RealtimeProvider, served: Voice | null): { voice: Voice; engine: RealtimeProvider } {
  if (!served || voiceEngineOf(served) === accountEngine) return { voice: stored, engine: accountEngine };
  return { voice: served, engine: voiceEngineOf(served) };
}

/**
 * The receptionist's (voice, engine) as its calls are served: the account's
 * voice through the call path's pipeline (callVoiceForChoice), read by
 * receptionistChoiceVoice. Shared by the picker (voiceChoiceFor) and the
 * « Voix et style » read (lib/voice/connector-voice-view.ts).
 */
export async function receptionistServedChoice(row: ChoiceAccountRow): Promise<{ voice: Voice; engine: RealtimeProvider }> {
  const served = await callVoiceForChoice(row, null);
  return receptionistChoiceVoice(currentInboundVoice(row.voiceConfig, row), effectiveRealtimeProvider(row.realtimeProvider), served);
}

export async function voiceChoiceFor(row: ChoiceAccountRow, isAdmin: boolean): Promise<TenantVoiceChoice> {
  const { voice, engine } = await receptionistServedChoice(row);
  return voiceChoiceOn(voice, engine, row.primaryLanguage, isAdmin);
}

/**
 * The tenant view of `voice` on `engine` (the engine its calls run on), with
 * the samples of THAT engine only: OpenAI recordings are keyed by voice name,
 * Gemini / Grok ones by our id, so an option can never carry another engine's
 * sample; none recorded for the language → no sampleUrl. A sample stored
 * for an (engine, language) pair OUR engine language table refuses is never
 * served (no sampleUrl). Also used for a connector's voice
 * (lib/connectors/voice-choice.ts).
 */
export async function voiceChoiceOn(voice: Voice, engine: RealtimeProvider, primaryLanguage: string | null, isAdmin: boolean): Promise<TenantVoiceChoice> {
  const language: SampleLanguage = (SAMPLE_LANGUAGES as readonly string[]).includes(primaryLanguage ?? "")
    ? (primaryLanguage as SampleLanguage)
    : "fr";
  // The agent's style when the viewer can hear it, else today's "warm".
  const style = sampleVisible({ style: voice.style }, isAdmin) ? voice.style : "warm";
  const samples = await availableSampleKeys();
  // The table the calls read (stored, else the defaults).
  const table = await choiceEngineDeps.languages();
  // OpenAI: the table is asked about the samples' render model (the offered latest, read).
  const renderModel = sampleRenderModel();
  return tenantVoiceChoice(voice, engine, (v) => {
    if (!sampleAllowed(v.engine, language, table, renderModel)) return null;
    // OpenAI recordings are keyed by voice name, Gemini / Grok ones by our id.
    const key = v.engine === "openai" ? v.name : v.id;
    const k = samples.find((x) => x.voiceId === key && x.style === style && x.language === language);
    return k ? versionedSampleUrl(k, k.createdAt) : null;
  });
}
