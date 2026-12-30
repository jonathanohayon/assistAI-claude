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
// engine), plus a STATE-BASED admin alert per account
// (lib/voice/choice-engine-alert.ts: started / daily reminder / recovered).

import { fireSafely } from "@/lib/agent/fire-safely";
import { decideInboundEngine, inboundReadsOn, LIVE_ENGINE_ALERT, NO_ENGINE_ALERT, type EngineAlert } from "@/lib/engine-override-load";
import type { EngineForCall } from "@/lib/engine-override";
import type { EngineLanguages } from "@/lib/engine-languages";
import { engineLanguagesOn, getEngineLanguages } from "@/lib/engine-languages-storage";
import { effectiveRealtimeProvider, type RealtimeProvider } from "@/lib/realtime-provider";
import { gptLiveServeDecision } from "@/lib/gpt-live";
import { gptLiveServed } from "@/lib/gpt-live-switch";
import type { DbTx } from "@/lib/tile-toggles";
import { speedKindOf, type SpeedKind } from "@/lib/voice/speed-kind";
import { tenantVoiceChoice, voiceEngineOf, type ListenRate, type TenantVoiceChoice } from "@/lib/voice/choice";
import type { Voice } from "@/lib/voice/contract";
import { inboundCallVoice, inboundTodayModel, type InboundCallConfig } from "@/lib/voice/inbound-call-voice";
import { previewPlaybackRate } from "@/lib/voice/preview-rate";
import { VOICE_PACES, type VoiceStyle } from "@/lib/voice/public";
import { receptionistCallSpeeds } from "@/lib/voice/reception-stored-voice";
import type { VoiceV2 } from "@/lib/voice/read";
import { SAMPLE_LANGUAGES, sampleVisible, versionedSampleUrl, type SampleLanguage } from "@/lib/voice/samples";
import { sampleAllowed } from "@/lib/voice/sample-plans";
import { sampleRenderModel } from "@/lib/voice/sample-model";
import { availableSampleKeys, sampleRendering } from "@/lib/voice/samples-store";
import {
  dbVoiceChoiceStateStore,
  decisionFailedWording,
  errorClass,
  onVoiceChoiceDecisionFailed,
  onVoiceChoiceDecisionOk,
  type ServedVoiceReader,
  type VoiceChoiceStateStore,
} from "@/lib/voice/choice-engine-alert";
import { currentInboundVoice } from "@/lib/voice/store";

export { voiceChoiceEngineFailedAlertKey, type ServedVoiceReader } from "@/lib/voice/choice-engine-alert";

/** The account row a choice is built from (an agent_configs row). */
export type ChoiceAccountRow = InboundCallConfig & { userId: string; voiceConfig: unknown };

/** The I/O of the picker's engine decision; tests replace members (restore them after). */
export const choiceEngineDeps: {
  /** `on` = the transaction that then saves with the answer; absent = the pool. */
  decide: (userId: string, config: ChoiceAccountRow, on?: DbTx) => Promise<{ decision: EngineForCall }>;
  languages: (on?: DbTx) => Promise<EngineLanguages>;
  alert: EngineAlert;
  /** The announced-failure state (lib/voice/choice-engine-alert.ts). */
  state: VoiceChoiceStateStore;
  now: () => number;
} = {
  // The picker is not a call: an ignored override is alerted by the calls, never here.
  decide: (userId, config, on) => decideInboundEngine(userId, config, NO_ENGINE_ALERT, on && inboundReadsOn(on)),
  languages: (on) => (on ? engineLanguagesOn(on) : getEngineLanguages()),
  alert: LIVE_ENGINE_ALERT,
  state: dbVoiceChoiceStateStore,
  now: () => Date.now(),
};

/**
 * The voice the account's inbound calls are served (`connectorVoice` = a
 * connector's stored voice, null = the receptionist's; `connectorVoiceV2` =
 * the same read as v2, whose preferred language is the call's), through the
 * call path's pipeline. null = the decision threw (fail-open: the caller shows
 * today's choice). The admin alert is STATE-BASED per account, whichever
 * reader threw (lib/voice/choice-engine-alert.ts: ONE « failed », ONE daily
 * reminder while it lasts, ONE « OK again » on the next success). `reader`
 * only words the log + alerts (default: the picker's). `tx` = the transaction
 * that then saves with the answer: the settings are read there, in a step of
 * their own, so that a read that fails still answers null and leaves the
 * transaction as it was.
 */
export async function callVoiceForChoice(
  row: ChoiceAccountRow,
  connectorVoice: Voice | null,
  connectorVoiceV2: VoiceV2 | null = null,
  reader: ServedVoiceReader = "voice picker",
  tx?: DbTx,
): Promise<Voice | null> {
  try {
    const read = async (on?: DbTx) => {
      const { decision } = await choiceEngineDeps.decide(row.userId, row, on);
      return { decision, languages: await choiceEngineDeps.languages(on) };
    };
    const { decision, languages } = await (tx ? tx.transaction(read) : read());
    const voice = inboundCallVoice({ config: row, connectorVoice, connectorVoiceV2, decision, languages }).voice;
    // FIRE-AND-FORGET (call path: optional features fail open): the recovery
    // check reads app_settings; a slow / hanging / throwing read never delays
    // nor changes the answer.
    trackAlertSideEffect(fireSafely(() => onVoiceChoiceDecisionOk({ userId: row.userId, reader }, choiceEngineDeps)));
    return voice;
  } catch (e) {
    const cls = errorClass(e);
    console.warn(decisionFailedWording(reader, cls, row.userId).log);
    // Fire-and-forget too: the caller returns null whatever the alert does,
    // and nothing reads the alert's outcome (no ordering needed).
    trackAlertSideEffect(fireSafely(() => onVoiceChoiceDecisionFailed({ userId: row.userId, reader, cls }, choiceEngineDeps)));
    return null;
  }
}

/** The alert side effects still in flight (fire-and-forget), for tests. */
const inFlightAlerts = new Set<Promise<unknown>>();

function trackAlertSideEffect(p: Promise<unknown>): void {
  inFlightAlerts.add(p);
  void p.finally(() => inFlightAlerts.delete(p));
}

/** Tests only: forget the side effects in flight (a test that left one hanging on purpose). */
export function forgetVoiceChoiceAlertsInFlight(): void {
  inFlightAlerts.clear();
}

/** Tests only: resolves once every alert side effect started so far has settled. */
export async function voiceChoiceAlertsSettled(): Promise<void> {
  while (inFlightAlerts.size) await Promise.all([...inFlightAlerts]);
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

/**
 * The RECEPTIONIST's choice (its voice brick), with the « Écouter » rate
 * (receptionistListenRate). The connector views read
 * accountVoiceChoiceWithoutRate: their calls and pace are not the
 * receptionist's.
 */
export async function voiceChoiceFor(row: ChoiceAccountRow, isAdmin: boolean): Promise<TenantVoiceChoice> {
  const { voice, engine } = await receptionistServedChoice(row);
  const choice = await voiceChoiceOn(voice, engine, row.primaryLanguage, isAdmin);
  const listenRate = receptionistListenRate(row, voice, engine, isAdmin);
  return { ...choice, ...(listenRate ? { listenRate } : {}), speedKind: receptionistSpeedKind(row, engine) };
}

/** How the receptionist's calls take the speed on `engine` (GPT-Live by the calls' own decision). PURE. */
export function receptionistSpeedKind(row: Pick<ChoiceAccountRow, "realtimeProvider" | "primaryLanguage">, engine: RealtimeProvider): SpeedKind {
  const live = gptLiveServed() && gptLiveServeDecision({ stored: row.realtimeProvider, connectorEngine: null, route: "account", servedEngine: engine, language: row.primaryLanguage }).live;
  return speedKindOf(engine, live);
}

/** The account's choice exactly as before the « Écouter » rate (no listenRate): the connector views. */
export async function accountVoiceChoiceWithoutRate(row: ChoiceAccountRow, isAdmin: boolean): Promise<TenantVoiceChoice> {
  const { voice, engine } = await receptionistServedChoice(row);
  return voiceChoiceOn(voice, engine, row.primaryLanguage, isAdmin);
}

/** The language the samples are listed in (the agent's, else "fr"). */
function choiceSampleLanguage(primaryLanguage: string | null): SampleLanguage {
  return (SAMPLE_LANGUAGES as readonly string[]).includes(primaryLanguage ?? "") ? (primaryLanguage as SampleLanguage) : "fr";
}

/** The style of the samples the choice lists: the agent's style when the viewer can hear it, else today's "warm". */
function choiceSampleStyle(voice: Voice, isAdmin: boolean): VoiceStyle {
  return sampleVisible({ style: voice.style }, isAdmin) ? voice.style : "warm";
}

/**
 * The receptionist's « Écouter » rate (PURE but for the stored read's
 * fail-soft event): the sample listed by voiceChoiceOn (same voice, style and
 * language) played at the call's tempo. `engine` = the engine the calls are
 * served on (receptionistServedChoice: the call path's own pipeline).
 *   - call speed: receptionistCallSpeeds (lib/voice/reception-stored-voice.ts,
 *     the function the pre-rendered opener uses: the worker's mapOpenAI);
 *   - sample speed: the speed the sample was RENDERED at, from the render's
 *     own options (lib/voice/samples-store.ts sampleRendering; absent = 1);
 *   - previewPlaybackRate: callSpeed / sampleSpeed on OpenAI, 1 elsewhere.
 * null when every rate is 1 (nothing to change: the payload stays as before).
 */
export function receptionistListenRate(
  row: ChoiceAccountRow,
  voice: Voice,
  engine: RealtimeProvider,
  isAdmin: boolean,
  env: Record<string, string | undefined> = process.env,
): ListenRate | null {
  const style = choiceSampleStyle(voice, isAdmin);
  const sampleSpeed = sampleRendering({ voiceId: voice.voiceId, style, language: choiceSampleLanguage(row.primaryLanguage) }).speed ?? 1;
  const speeds = receptionistCallSpeeds({ ...row, model: inboundTodayModel(row) }, env);
  const rate = (callSpeed: number) => previewPlaybackRate({ engine, callSpeed, sampleSpeed });
  const out: ListenRate = {
    stored: rate(speeds.stored),
    pace: Object.fromEntries(VOICE_PACES.map((p) => [p, rate(speeds.byPace[p])])) as ListenRate["pace"],
  };
  return out.stored === 1 && Object.values(out.pace).every((r) => r === 1) ? null : out;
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
  const language = choiceSampleLanguage(primaryLanguage);
  // The agent's style when the viewer can hear it, else today's "warm".
  const style = choiceSampleStyle(voice, isAdmin);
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
