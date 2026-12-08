// THE OpenAI model a call runs on when the account has no explicit choice:
// the supplier's LATEST offered model, read from the shared catalogue
// (tamara-voice/catalogue offeredModels("openai")[0]). The model id is never
// typed in lib/ or app/: offering a newer model, or rolling back, is a
// tamara-voice release (OFFERED_MODELS), not a web change.
//
// SERVER-ONLY (imports the catalogue; never reachable from a client bundle).
//
// THE RULE (VP 2026-12-08, binding):
//   (a) the account default: a stored agent_configs.model that is EMPTY or
//       EXACTLY the column default (lib/engine-resolve.ts
//       followsLatestOpenaiModel) resolves to the latest; any OTHER stored
//       id is an admin's explicit choice and is kept as is;
//   (b) the fallback: OpenAI's "default model" candidate of the
//       ENGINE × LANGUAGE fallback and every former `|| "gpt-realtime-2"`
//       default go through defaultOpenaiModel().
// No migration, no data rewrite: the column default stays; resolution
// happens at read time, here.
//
// FAIL-OPEN (call path): if the catalogue offers no usable OpenAI model (a
// throw, an empty list), defaultOpenaiModel() returns TODAY's model (the
// column default, CLIENT_DEFAULT_MODEL), never fails a config, and raises
// ONE deduplicated admin alert (alertAdmins' ledger, one per day; in-process
// at most one attempt per THROTTLE_MS, so a config build that resolves the
// model several times asks once).

import { offeredModels } from "tamara-voice/catalogue";

import { CLIENT_DEFAULT_MODEL, followsLatestOpenaiModel } from "@/lib/openai-default-model";

const DAY_MS = 24 * 60 * 60 * 1000;
const THROTTLE_MS = 10 * 60 * 1000;

/** The admin alert ledger key of an unusable catalogue (one alert per day). */
export const OPENAI_LATEST_MODEL_ALERT_KEY = "openai_latest_model_unavailable";

// Model ids as the engine override accepts them (bounded, no spaces).
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

type AlertArgs = { key: string; subject: string; body: string; dedupMs: number; severity?: "critical" | "warning" | "info" };
type AlertSink = (args: AlertArgs) => Promise<unknown>;

const CATALOGUE = (): readonly string[] => offeredModels("openai");
// The live sink, loaded lazily: importing this module never loads lib/db.
const LIVE_ALERT: AlertSink = async (args) => (await import("@/lib/alerts")).alertAdmins(args);

let offered: () => readonly string[] = CATALOGUE;
let alertSink: AlertSink = LIVE_ALERT;
let lastAlertAt = -Infinity;

/** The class of a thrown value, never its message. */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

/**
 * The supplier's latest offered OpenAI model (the catalogue's first). THROWS
 * when the catalogue offers none (or a malformed id): callers on a call path
 * use defaultOpenaiModel(), which fails open.
 */
export function latestOpenaiModel(): string {
  const id = offered()[0];
  if (typeof id !== "string" || !MODEL_RE.test(id)) {
    throw new Error("tamara-voice/catalogue offers no usable OpenAI model");
  }
  return id;
}

function reportUnavailable(e: unknown): void {
  const now = Date.now();
  if (now - lastAlertAt < THROTTLE_MS) return;
  lastAlertAt = now;
  const cls = errorClass(e);
  console.warn(`[openai-latest-model] catalogue unusable (${cls}); serving ${CLIENT_DEFAULT_MODEL}`);
  try {
    void Promise.resolve(
      alertSink({
        key: OPENAI_LATEST_MODEL_ALERT_KEY,
        subject: "OpenAI default model unavailable",
        body: `The voice catalogue offers no usable OpenAI model (${cls}). Calls on the OpenAI default keep running on ${CLIENT_DEFAULT_MODEL} until this is fixed.`,
        dedupMs: DAY_MS,
        severity: "warning",
      }),
    ).catch(() => undefined);
  } catch {
    // Alerting must never fail the caller.
  }
}

/**
 * OpenAI's default model for a call: the latest offered model; on a catalogue
 * failure, today's model (CLIENT_DEFAULT_MODEL) + one deduplicated admin
 * alert. Never throws.
 */
export function defaultOpenaiModel(): string {
  try {
    return latestOpenaiModel();
  } catch (e) {
    reportUnavailable(e);
    return CLIENT_DEFAULT_MODEL;
  }
}

/**
 * The OpenAI model served for a stored agent_configs.model: the default
 * (empty / the column default) → defaultOpenaiModel(); any other stored id →
 * kept exactly as stored. Never throws.
 */
export function servedOpenaiModel(stored: string | null | undefined): string {
  return followsLatestOpenaiModel(stored) ? defaultOpenaiModel() : (stored as string);
}

/**
 * TEST-ONLY (scripts/tests): replace the catalogue read and / or the alert
 * sink; returns the restore function. Refused in production.
 */
export function setOpenaiCatalogueForTests(over: { offered?: () => readonly string[]; alert?: AlertSink }): () => void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("setOpenaiCatalogueForTests is test-only and refused in production");
  }
  const prev = { offered, alertSink, lastAlertAt };
  if (over.offered) offered = over.offered;
  if (over.alert) alertSink = over.alert;
  lastAlertAt = -Infinity;
  return () => {
    offered = prev.offered;
    alertSink = prev.alertSink;
    lastAlertAt = prev.lastAlertAt;
  };
}
