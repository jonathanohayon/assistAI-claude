// OpenAI GPT-Live (#671, tamara-voice v0.5.0): an ADMIN-ONLY engine for the
// reception products. SERVER-SIDE, pure.
//
// STORAGE: agent_configs.realtime_provider = "openai_live", set ONLY by an
// admin (the account's own setting; never a product override, never a
// tenant). The VOICE layer is not told: effectiveRealtimeProvider reads the
// value as "openai" (unknown → OpenAI, as before), so the account's voice,
// its voice picker and its connectors' « auto » voices are an OpenAI
// account's, and switching to GPT-Live and back leaves every voice byte as
// it was. GPT-Live speaks the account's OpenAI voice, mapped by the worker
// (tamara-voice gptLiveOptions: marin and cedar keep their voice, the others
// go by gender).
//
// SERVING: the call path builds the payload exactly as for an OpenAI
// account, then gptLiveServeDecision says whether this call runs on GPT-Live.
// Only `realtimeProvider` changes ("openai_live"); `model` stays the OpenAI
// model (the worker's failover). GPT-Live when ALL hold:
//   - the site switch GPT_LIVE_SERVED is on (lib/gpt-live-switch.ts, read by
//     the caller, lib/agent/inbound-served-engine.ts; off by default);
//   - the stored value is "openai_live": on the account's own reception,
//     the account's (agent_configs.realtime_provider); on a connector's
//     route, the CONNECTOR's own voice engine (connectors.voice_config,
//     tamara-voice v0.7.0 VOICE_ENGINES) as the pipeline served it, never
//     the account's (a connector in « auto » on a GPT-Live account → OpenAI);
//   - the engine the pipeline served is OpenAI (no product override or
//     language fallback moved it elsewhere);
//   - the call's language is one GPT-Live speaks (fr / en: the package's
//     table; never Hebrew). Otherwise: OpenAI, as served, and the reason.
// A MICROPHONE TEST follows the same rule on its DRAFT engine and language: it
// runs on the engine the agent's calls will run on (the worker stops it at 120 s
// on every engine).
// Until the worker pins tamara-voice v0.5.0, it reads "openai_live" as
// unknown → OpenAI: the call runs on OpenAI, never silent.

import { DEFAULT_ENGINE_LANGUAGES, DEFAULT_GPT_LIVE_MODEL, MODEL_DISPLAY } from "tamara-voice/catalogue";

import { GPT_LIVE_CODE_FIGURE, type PerMinuteDisplay } from "@/lib/finance/rates";

/** GPT-Live's model id (the package's constant; the one place the web reads it). */
export const GPT_LIVE_MODEL: string = DEFAULT_GPT_LIVE_MODEL;

/** The stored / served value. */
export const GPT_LIVE = "openai_live" as const;
export type GptLive = typeof GPT_LIVE;

/** Is the account's stored engine GPT-Live? (exact value, as parseRealtimeProvider stores it) */
export function isGptLiveStored(stored: string | null | undefined): boolean {
  return stored === GPT_LIVE;
}

/** The languages GPT-Live speaks: the package's table (fr / en), never edited here. */
export function gptLiveLanguages(): readonly string[] {
  return [...(DEFAULT_ENGINE_LANGUAGES[GPT_LIVE]?.["*"] ?? [])];
}

export function gptLiveSpeaks(language: string | null | undefined): boolean {
  return !!language && gptLiveLanguages().includes(language.trim().toLowerCase());
}

export type GptLiveServeInput = {
  /** agent_configs.realtime_provider as stored. */
  stored: string | null | undefined;
  /**
   * The connector's own voice engine on a connector's route (the served
   * voice's engine: the stored one unless the pipeline moved it); ignored on
   * the account's route.
   */
  connectorEngine?: string | null;
  /** The inbound route: the account's own reception, or a connector's. */
  route: "account" | "connector";
  /** The engine the pipeline served (after the override and the language guard). */
  servedEngine: string;
  /** The call's language. */
  language: string | null | undefined;
};

export type GptLiveServeDecision =
  | { live: true }
  | { live: false; reason: "switch_off" | "not_set" | "connector" | "engine_moved" | "language" };

export function gptLiveServeDecision(i: GptLiveServeInput): GptLiveServeDecision {
  if (i.route === "account") {
    if (!isGptLiveStored(i.stored)) return { live: false, reason: "not_set" };
  } else if (!isGptLiveStored(i.connectorEngine)) {
    // A connector that did not choose GPT-Live: never the account's GPT-Live.
    return { live: false, reason: isGptLiveStored(i.stored) ? "connector" : "not_set" };
  }
  if (i.servedEngine !== "openai") return { live: false, reason: "engine_moved" };
  if (!gptLiveSpeaks(i.language)) return { live: false, reason: "language" };
  return { live: true };
}

/** The served engine settings on GPT-Live: `realtimeProvider` only; every other byte as built. */
export function onGptLive<T extends { realtimeProvider: string }>(engine: T, d: GptLiveServeDecision): T | (Omit<T, "realtimeProvider"> & { realtimeProvider: GptLive }) {
  return d.live ? { ...engine, realtimeProvider: GPT_LIVE } : engine;
}

/** The admin line (VP 15/12): one copy, browser-safe (lib/gpt-live-copy.ts). */
export { GPT_LIVE_ADMIN_LINE } from "@/lib/gpt-live-copy";

/** GPT-Live's per-minute cost for the ADMIN screens: the published code figure (an EngineCost / PerMinuteDisplay). */
export function gptLiveCost(): PerMinuteDisplay {
  return { usdPerMinute: GPT_LIVE_CODE_FIGURE.usd, source: "code", kind: GPT_LIVE_CODE_FIGURE.kind };
}

/** What the admin account page's switch shows (GET /api/admin/users/[id]/engine `gptLive`). */
export type GptLiveState = {
  on: boolean;
  /** Can it be switched ON for this account (its reception, in a language GPT-Live speaks)? */
  servable: boolean;
  reason?: "no_reception" | "language";
  cost: PerMinuteDisplay;
};

export function gptLiveState(i: { stored: string | null | undefined; hasReception: boolean; language: string | null | undefined }): GptLiveState {
  const on = isGptLiveStored(i.stored);
  const reason = !i.hasReception ? "no_reception" : !gptLiveSpeaks(i.language || "fr") ? "language" : undefined;
  return { on, servable: !reason, ...(reason ? { reason } : {}), cost: gptLiveCost() };
}

// ── A GPT-Live model id is NEVER an OpenAI Realtime model ─────────────────
// (OpenAI rejects it at session start). Where one can be stored: a vox
// connector's voice {engine "openai_live", advanced.model "gpt-live-1.1"}
// (the GPT-Live engine option), an account's model column (an admin's free
// text). The worker never reads a GPT-Live model from the payload: GPT-Live
// runs tamara-voice gptLiveOptions' model (env GPT_LIVE_MODEL, else
// DEFAULT_GPT_LIVE_MODEL); the payload's `model` is the OpenAI model, the
// GPT-Live session's failover (worker src/gpt-live.ts gptLiveModelOptions,
// agent.ts createFailoverOpenaiModel({ storedModel: cfg.model })). So the call
// path and the « Voix et style » view read such a voice / column WITHOUT that
// model: the OpenAI model is filled exactly as for no model.

/** Is `model` a GPT-Live model id (the catalogue's openai_live rows)? */
export function isGptLiveModel(model: string | null | undefined): boolean {
  return !!model && Object.prototype.hasOwnProperty.call(MODEL_DISPLAY, model) && MODEL_DISPLAY[model]!.engine === "openai_live";
}

/** The model as an OpenAI model: a GPT-Live id → null (« the default »), any other value as is. */
export function openaiModelOrNull(model: string | null | undefined): string | null | undefined {
  return isGptLiveModel(model) ? null : model;
}

/** A voice read for the call / the view: a GPT-Live model id dropped (the same object when there is none). */
export function withoutGptLiveModel<V extends { advanced: { model: string | null } }>(voice: V): V {
  return isGptLiveModel(voice.advanced.model) ? { ...voice, advanced: { ...voice.advanced, model: null } } : voice;
}
