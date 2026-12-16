// THE OpenAI model a call runs on when the account has no explicit choice:
// the supplier's LATEST offered model, read from the shared catalogue
// (tamara-voice/catalogue offeredModels("openai")[0]). The model id is never
// typed in lib/ or app/: offering a newer model, or rolling back, is a
// tamara-voice release (OFFERED_MODELS), not a web change.
//
// SERVER-ONLY (imports the catalogue; never reachable from a client bundle).
//
// THE RULE (VP 2026-12-08, binding) is tamara-voice's, imported, never
// copied: isDefaultOpenaiModel / resolveOpenaiModel / LEGACY_DEFAULT_OPENAI_MODEL
// (tamara-voice/catalogue, v0.4.5). This module is the web's ONE importer of
// them, re-exports them for the server modules, and adds the fail-open.
//   (a) the account default: a stored agent_configs.model that means the
//       default (isDefaultOpenaiModel: null, empty / blank, or exactly the
//       legacy column default) resolves to the latest; any OTHER stored id is
//       an admin's explicit choice and is kept exactly as stored;
//   (b) the fallback: OpenAI's "default model" candidate of the
//       ENGINE × LANGUAGE fallback and every former `|| "gpt-realtime-2"`
//       default go through defaultOpenaiModel().
//   (c) BY THE SERVED ENGINE (VP 2026-12-08): the rule applies only to what
//       is served ON OpenAI (after the engine override and the language
//       guard: openaiServedVoice / servedModelOn). A call served on Gemini /
//       Grok keeps today's bytes, its legacy `model` leaf included. A product
//       override stored as {openai, 'gpt-realtime-2'} means the default too.
//   (d) RETIRING IDS (VP 2026-12-16, binding): a stored / served REALTIME id
//       on the supplier's retiring list (lib/openai-retiring-models.ts, the ONE
//       list: isRetiringRealtimeOpenaiModel) is MAPPED to the same latest the
//       default resolves to, on EVERY path (inbound, live / mic test, the
//       opener render, sales / campaign / outbound test, the env model). No
//       date / clock comparison: listed = mapped, before and after its
//       shutdown date. A non-listed explicit id is kept exactly. Only
//       kind "realtime" rows map: a transcription / TTS id is never a session
//       model, so it is never rewritten (it passes through as any explicit id).
// No migration, no data rewrite: the column default stays; resolution
// happens at read time, here (the admin count still counts STORED ids).
//
// FAIL-OPEN (call path): if tamara-voice's resolveOpenaiModel throws (no
// OpenAI model offered), the call gets TODAY's value (the legacy column
// default, LEGACY_DEFAULT_OPENAI_MODEL), never a failed config, and raises
// ONE deduplicated admin alert (alertAdmins' ledger, one per day; in-process
// at most one attempt per THROTTLE_MS, so a config build that resolves the
// model several times asks once).

import { isDefaultOpenaiModel, LEGACY_DEFAULT_OPENAI_MODEL, resolveOpenaiModel } from "tamara-voice/catalogue";

import { isRetiringRealtimeOpenaiModel } from "@/lib/openai-retiring-models";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import type { Voice } from "@/lib/voice/contract";

// tamara-voice's rule, re-exported for the web's server modules (one importer).
export { isDefaultOpenaiModel, LEGACY_DEFAULT_OPENAI_MODEL };

const DAY_MS = 24 * 60 * 60 * 1000;
const THROTTLE_MS = 10 * 60 * 1000;

/** The admin alert ledger key of an unusable catalogue (one alert per day). */
export const OPENAI_LATEST_MODEL_ALERT_KEY = "openai_latest_model_unavailable";

type AlertArgs = { key: string; subject: string; body: string; dedupMs: number; severity?: "critical" | "warning" | "info" };
type AlertSink = (args: AlertArgs) => Promise<unknown>;
type Resolve = (id: string | null | undefined) => string;

// The live sink, loaded lazily: importing this module never loads lib/db.
const LIVE_ALERT: AlertSink = async (args) => (await import("@/lib/alerts")).alertAdmins(args);

let resolve: Resolve = resolveOpenaiModel;
let alertSink: AlertSink = LIVE_ALERT;
let lastAlertAt = -Infinity;

/** The class of a thrown value, never its message. */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

/**
 * The supplier's latest offered OpenAI model: tamara-voice's
 * resolveOpenaiModel for "the default". THROWS when none is offered: callers
 * on a call path use defaultOpenaiModel(), which fails open.
 */
export function latestOpenaiModel(): string {
  return resolve(null);
}

function reportUnavailable(e: unknown, served: string): void {
  const now = Date.now();
  if (now - lastAlertAt < THROTTLE_MS) return;
  lastAlertAt = now;
  const cls = errorClass(e);
  // The value actually served (the caller's today value), not a fixed id.
  console.warn(`[openai-latest-model] no OpenAI model offered (${cls}); serving ${served}`);
  try {
    void Promise.resolve(
      alertSink({
        key: OPENAI_LATEST_MODEL_ALERT_KEY,
        subject: "OpenAI default model unavailable",
        body: `The voice catalogue offers no usable OpenAI model (${cls}). Calls on the OpenAI default keep running on ${LEGACY_DEFAULT_OPENAI_MODEL} until this is fixed.`,
        dedupMs: DAY_MS,
        severity: "warning",
      }),
    ).catch(() => undefined);
  } catch {
    // Alerting must never fail the caller.
  }
}

/**
 * True when a stored / served OpenAI model value runs on the latest offered
 * model: it means the default (tamara-voice isDefaultOpenaiModel) OR it is a
 * listed retiring realtime id (rule (d), no date). Anything else is an
 * explicit choice, kept exactly.
 */
export function servedAsLatestOpenaiModel(stored: string | null | undefined): boolean {
  return isDefaultOpenaiModel(stored) || isRetiringRealtimeOpenaiModel(stored);
}

/**
 * The OpenAI model served for a stored value: tamara-voice's
 * resolveOpenaiModel (the default → the latest offered; a listed retiring
 * realtime id → the same latest; any other id exactly as given). If it throws: today's value (the stored id, or the legacy column
 * default for a default value) + one deduplicated admin alert. Never throws.
 */
export function servedOpenaiModel(stored: string | null | undefined): string {
  return servedOpenaiModelOr(stored, isDefaultOpenaiModel(stored) ? LEGACY_DEFAULT_OPENAI_MODEL : (stored as string));
}

/**
 * servedOpenaiModel with the caller's own "today's value" for the fail-open:
 * tamara-voice's resolveOpenaiModel, or `today` + the same deduplicated admin
 * alert if it throws. For a path whose pre-change value is not the legacy
 * column default (the landing demo: an empty model ran the env default).
 * Never throws.
 */
export function servedOpenaiModelOr(stored: string | null | undefined, today: string): string {
  try {
    // Rule (d): a retiring realtime id resolves as "the default" (the latest).
    return resolve(isRetiringRealtimeOpenaiModel(stored) ? null : stored);
  } catch (e) {
    reportUnavailable(e, today);
    return today;
  }
}

/**
 * ADMIN DISPLAY ONLY (VP 2026-12-16: an admin must never be misled about the
 * model an account runs): for a STORED explicit id on the retiring realtime
 * list (rule (d)), the model the call serves for it, computed by the SAME
 * servedOpenaiModel the call uses; null when nothing differs (the default
 * marker is shown as "latest, default" already, a non-listed id is served as
 * stored, the fail-open served the stored id). Never throws.
 */
export function servedModelForRetiring(stored: string | null | undefined): string | null {
  if (!isRetiringRealtimeOpenaiModel(stored) || isDefaultOpenaiModel(stored)) return null;
  const served = servedOpenaiModel(stored);
  return served !== stored ? served : null;
}

/** OpenAI's default model for a call: servedOpenaiModel of "the default". Never throws. */
export function defaultOpenaiModel(): string {
  return servedOpenaiModel(null);
}

/**
 * The OpenAI model when nothing is chosen (no account, no request, no stored
 * value): REALTIME_MODEL when set (non-blank), else defaultOpenaiModel() (the
 * latest offered; fail-open to the legacy column default + one alert). Never
 * a typed id: the former literal defaults ("gpt-realtime" in /api/session and
 * the outbound model) named a model OpenAI shuts down. Never throws.
 */
export function envOrDefaultOpenaiModel(): string {
  const env = process.env.REALTIME_MODEL?.trim();
  // Rule (d): an env value on the retiring list is mapped too (fail-open: the env value).
  return env ? (isRetiringRealtimeOpenaiModel(env) ? servedOpenaiModelOr(null, env) : env) : defaultOpenaiModel();
}

/**
 * The model a call SERVED on `engine` runs on: on OpenAI, servedOpenaiModel;
 * every other engine's value untouched (today's bytes).
 */
export function servedModelOn(engine: RealtimeProvider, model: string | null | undefined): string {
  return engine === "openai" ? servedOpenaiModel(model) : (model as string);
}

/**
 * THE last step of a served voice (inbound pipeline, after the engine
 * override and the language guard): a voice served on OpenAI whose model
 * means the default, or is a listed retiring realtime id (rule (d)), gets the
 * latest offered model (fail-open: the default → the legacy column default, a
 * retiring id → itself, + one alert). A voice on Gemini / Grok, or with a
 * non-listed explicit model, is returned AS IS (the same object: today's bytes).
 */
export function openaiServedVoice(voice: Voice): Voice {
  const engine = voice.engine === "auto" ? "openai" : voice.engine;
  if (engine !== "openai" || !servedAsLatestOpenaiModel(voice.advanced.model)) return voice;
  return { ...voice, advanced: { ...voice.advanced, model: servedOpenaiModel(voice.advanced.model) } };
}

/**
 * The last step of a SALES voice (campaign / outbound test): ONLY rule (d).
 * A voice served on OpenAI whose model is a listed retiring realtime id (a
 * product / client sales override, the fallback's legacy candidate, a retiring
 * REALTIME_MODEL) gets the latest offered model; every other voice is returned
 * AS IS (the same object: today's bytes; sales keep their own default rule).
 */
export function openaiRetiringMappedVoice(voice: Voice): Voice {
  const engine = voice.engine === "auto" ? "openai" : voice.engine;
  if (engine !== "openai" || !isRetiringRealtimeOpenaiModel(voice.advanced.model)) return voice;
  return { ...voice, advanced: { ...voice.advanced, model: servedOpenaiModel(voice.advanced.model) } };
}

/**
 * TEST-ONLY (scripts/tests): replace tamara-voice's resolveOpenaiModel (e.g.
 * a mock latest, or a throw) and / or the alert sink; returns the restore
 * function. Refused in production.
 */
export function setOpenaiCatalogueForTests(over: { resolve?: Resolve; alert?: AlertSink }): () => void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("setOpenaiCatalogueForTests is test-only and refused in production");
  }
  const prev = { resolve, alertSink, lastAlertAt };
  if (over.resolve) resolve = over.resolve;
  if (over.alert) alertSink = over.alert;
  lastAlertAt = -Infinity;
  return () => {
    resolve = prev.resolve;
    alertSink = prev.alertSink;
    lastAlertAt = prev.lastAlertAt;
  };
}

/** TEST-ONLY helper: a resolver serving `latest` for the default, delegating the verdict to tamara-voice. */
export function mockLatestResolver(latest: string): Resolve {
  return (id) => (isDefaultOpenaiModel(id) ? latest : (id as string));
}
