// « Voix et style » (voice module, mount): the browser side of the save, pure
// over an injected fetch so the unit suite drives every branch
// (scripts/tests/vox-voice-style-block.test.ts).
//
// The route, one per viewer (app/api/vox/connectors/[id]/voice/route.ts and
// app/api/admin/users/[userId]/connectors/[id]/voice/route.ts; contract:
// lib/voice/connector-voice-save.ts; same bodies, same answers):
//   a tenant: `/api/vox/connectors/${id}/voice`;
//   an admin viewing the account's agent (its ADMIN TWIN): `/api/admin/users/${userId}/connectors/${id}/voice`.
//   PATCH { profile, engineTag, ifMatch } → 200 a NEW view (toBrowserView's shape: no engine, no model)
//     400 { error: "invalid_body" | "invalid_profile" } · 401 · 403 (verified-e-mail gate)
//     404 (empty) · 409 { error, view } (engine_changed | stale | engine_unresolved | unreadable;
//     `view` = the saved state) · 429 { error: "rate_limited" } · 503 { error: "unavailable" }
//   GET → 200 the view (the 409 fallback when its `view` is missing or malformed).
// Nothing is written on a non-200. A raw body never reaches the screen: every
// answer maps to a sentence KEY (Vox.account.voiceStyle.errors.* or an
// existing vox sentence for 401 / 403).
import type { BrowserVoiceView } from "@/lib/voice/connector-voice-view";

import type { EngineSaveBody } from "./engine-change";
import type { VoiceSaveBody } from "./voice-style-draft";

/** Who the block saves as: a tenant, or an admin viewing the account `userId` (the admin twin route). */
export type VoiceRouteTarget = { viewer: "tenant" } | { viewer: "admin"; userId: string };

/** The save / read route of one connector's voice, for that viewer (the ONE place both paths are written). */
export function voiceRoutePath(target: VoiceRouteTarget, connectorId: string): string {
  const id = encodeURIComponent(connectorId);
  return target.viewer === "admin" ? `/api/admin/users/${encodeURIComponent(target.userId)}/connectors/${id}/voice` : `/api/vox/connectors/${id}/voice`;
}

/** The body cap the route enforces (4 KB): a larger body is never sent. */
export const VOICE_SAVE_MAX_BYTES = 4096;

export type VoxFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** A status + its parsed JSON (null = no / unreadable JSON). */
export type VoiceAnswer = { status: number; body: unknown };

/** The injectable I/O: the block's tests pass fakes, the page the real fetch. */
export type VoiceStyleIO = {
  saveVoice: (connectorId: string, body: VoiceSaveBody | EngineSaveBody) => Promise<VoiceAnswer>;
  fetchVoiceView: (connectorId: string) => Promise<VoiceAnswer>;
};

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function voiceStyleIO(target: VoiceRouteTarget, fetchImpl: VoxFetch = (i, init) => fetch(i, init)): VoiceStyleIO {
  return {
    saveVoice: async (connectorId, body) => {
      const res = await fetchImpl(voiceRoutePath(target, connectorId), {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await readJson(res) };
    },
    fetchVoiceView: async (connectorId) => {
      const res = await fetchImpl(voiceRoutePath(target, connectorId), { method: "GET", credentials: "same-origin", cache: "no-store" });
      return { status: res.status, body: await readJson(res) };
    },
  };
}

const STYLE_KEYS = ["speed", "warmth", "emotion"];
const LANGS = ["fr", "en", "he", "es", "ar", "ru"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The browser view's shape, checked field by field (a 200 or a 409's `view` that fails it is not rendered). */
export function isVoiceView(v: unknown): v is BrowserVoiceView {
  if (!isObj(v) || typeof v.ifMatch !== "string" || !v.ifMatch) return false;
  // The engine travels only as an opaque tag; a view naming an engine or a model is not a browser view.
  if (!(v.engineTag === null || (typeof v.engineTag === "string" && v.engineTag !== ""))) return false;
  if ("engine" in v || "model" in v) return false;
  const p = v.profile;
  if (p !== null && !(isObj(p) && typeof p.voiceId === "string" && !("engine" in p) && !("model" in p))) return false;
  const d = v.display;
  if (!isObj(d) || !Array.isArray(d.controls) || !Array.isArray(d.languages)) return false;
  const stopOk = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 4;
  for (const c of d.controls) {
    if (!isObj(c) || !STYLE_KEYS.includes(c.key as string) || typeof c.inTest !== "boolean" || !stopOk(c.stop) || typeof c.isDefault !== "boolean" || typeof c.fromPreset !== "boolean") return false;
  }
  for (const l of d.languages) if (!isObj(l) || !LANGS.includes(l.code as string) || typeof l.isDefault !== "boolean") return false;
  return true;
}

/** The sentence keys of the block's own errors (Vox.account.voiceStyle.errors.*). */
export type VoiceStyleError = "stale" | "changed" | "invalid" | "notFound" | "rateLimited" | "failed" | "languageForEngine";
/** A sentence: the block's own error, or an existing vox sentence for 401 / 403. */
export type VoiceStyleSentence = { kind: "error"; key: VoiceStyleError } | { kind: "signedOut" } | { kind: "forbidden" };

export type VoiceSaveOutcome =
  | { kind: "saved"; view: BrowserVoiceView }
  /**
   * A refused save: its sentence, and (409) the SAVED view to render in place, or null. `fields` (400 only, Q2): the
   * body's field list AS SENT (« voice.<id> », lib/api/refusal.ts), never shown: the adapter maps it to neutral ids.
   */
  | { kind: "refused"; sentence: VoiceStyleSentence; view: BrowserVoiceView | null; fields?: string[] };

// unreadable: the stored voice can't be read; the saved view is shown with the plain « failed » sentence.
// language_unsupported_by_engine (M3, decision 6's backstop): the engine doesn't speak the language: the view + « choose a language ».
const KNOWN_409: Record<string, VoiceStyleError> = { stale: "stale", engine_changed: "changed", engine_unresolved: "changed", unreadable: "failed", language_unsupported_by_engine: "languageForEngine" };

const err = (key: VoiceStyleError): VoiceStyleSentence => ({ kind: "error", key });

/**
 * One save, start to end: the PATCH, then (a 409 whose `view` is missing or
 * malformed, with a known code) ONE GET for the saved view. Never throws.
 */
export async function runVoiceSave(io: VoiceStyleIO, connectorId: string, body: VoiceSaveBody | EngineSaveBody): Promise<VoiceSaveOutcome> {
  if (new TextEncoder().encode(JSON.stringify(body)).length > VOICE_SAVE_MAX_BYTES) return { kind: "refused", sentence: err("invalid"), view: null };
  let a: VoiceAnswer;
  try {
    a = await io.saveVoice(connectorId, body);
  } catch {
    return { kind: "refused", sentence: err("failed"), view: null };
  }
  const code = isObj(a.body) && typeof a.body.error === "string" ? a.body.error : null;
  if (a.status === 200) return isVoiceView(a.body) ? { kind: "saved", view: a.body } : { kind: "refused", sentence: err("failed"), view: null };
  if (a.status === 409) {
    const known = code !== null && Object.prototype.hasOwnProperty.call(KNOWN_409, code) ? KNOWN_409[code] : null;
    const view = isObj(a.body) && isVoiceView(a.body.view) ? a.body.view : null;
    if (view) return { kind: "refused", sentence: err(known ?? "changed"), view };
    if (!known) return { kind: "refused", sentence: err("failed"), view: null };
    try {
      const g = await io.fetchVoiceView(connectorId);
      if (g.status === 200 && isVoiceView(g.body)) return { kind: "refused", sentence: err(known), view: g.body };
    } catch {
      // falls through: no saved view to show
    }
    return { kind: "refused", sentence: err("failed"), view: null };
  }
  if (a.status === 400) {
    const fields = isObj(a.body) && Array.isArray(a.body.fields) ? a.body.fields.filter((f): f is string => typeof f === "string") : [];
    return { kind: "refused", sentence: err("invalid"), view: null, ...(fields.length ? { fields } : {}) };
  }
  if (a.status === 401) return { kind: "refused", sentence: { kind: "signedOut" }, view: null };
  if (a.status === 403) return { kind: "refused", sentence: { kind: "forbidden" }, view: null };
  if (a.status === 404) return { kind: "refused", sentence: err("notFound"), view: null };
  if (a.status === 429) return { kind: "refused", sentence: err("rateLimited"), view: null };
  return { kind: "refused", sentence: err("failed"), view: null };
}

/** The message key (under Vox) of a sentence: 401 / 403 reuse the existing vox sentences. */
export function sentenceKey(s: VoiceStyleSentence): string {
  if (s.kind === "signedOut") return "account.settings.timeZone.errors.signed_out";
  if (s.kind === "forbidden") return "account.agent.refused.generic";
  if (s.key === "languageForEngine") return "account.engineSelect.chooseLanguage";
  return `account.voiceStyle.errors.${s.key}`;
}
