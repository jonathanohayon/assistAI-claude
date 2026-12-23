// The « Voix et style » GET + SAVE of one connector (an agent of the
// account). SERVER-ONLY. Every I/O is injected: the routes wire the real ones
// (lib/voice/connector-voice-deps.ts), tests inject fakes or the real DB deps.
//
// Routes:
//   GET / PATCH /api/vox/connectors/[id]/voice                 the tenant (vox account only), viewer "tenant"
//   GET / PATCH /api/admin/users/[userId]/connectors/[id]/voice an admin on a tenant's agent, viewer "admin"
//   PATCH /api/vox/connectors/[id]/save                        the one-request save of the agent + its voice
//                                                               (lib/connectors/agent-save.ts: prepareConnectorVoiceSave,
//                                                               its write on the connector's transaction)
//
// GET → 200 ConnectorVoiceView (lib/voice/connector-voice-view.ts), with the
// style controls opened to tenants read NOW (getStyleOpened; never from the
// client).
//
// What the BROWSER receives (the GET, every PATCH 200 and every 409 `view`)
// is #583's toBrowserView(view): no engine, no model, no supplier word; the
// engine the screen was built for travels as an opaque `engineTag`
// (engineTagFor: sha256 of the resolved engine + model, not a secret).
//
// PATCH body EXACTLY { profile, engineTag, ifMatch } (JSON, at most 4 KB):
//   profile    the tenant keys being edited: voiceId (the voice's SLUG, « liat »,
//              issue #666; mapped here to our catalogue id, lib/voice/voice-slugs.ts
//              voiceIdFromWire; our id itself is still taken for one release), style,
//              language; NEVER engine / model (present → 400 invalid_body;
//              omitted = the stored values kept); and the OWNER keys
//              (lib/voice/owner-voice-edit.ts), each only when edited: patience,
//              bargeIn, noiseReduction, languageLock, keyTerms, pronunciations,
//              advanced.{minInterruptionMs, idleHangupSec, maxDurationMin, speed}
//              (voiceProfileSchema's limits); any other advanced key (the engine
//              settings: admin-only) → 400 invalid_profile, its neutral id
//              With VOX_VOICE_TONES open to the account, on a vox account (else an
//              unknown key, refused as before): tone, one of view.tones. It clears
//              warmth and emotion (null beside it is accepted, another value is
//              400 invalid_profile, « voice.style ») and leaves the speed.
//   engineTag  the view's `engineTag` (the engine + model the screen showed)
//   ifMatch    the view's `ifMatch` (NULL_VOICE_CONFIG_IF_MATCH: no own voice yet)
// M3, ONLY with VOX_ENGINE_CHOICE=on (lib/voice/engine-choice-switch.ts) on a
// vox account (else a 4th key is invalid_body, as before):
//   engineOption?  an option key of view.engineChoice.options, or "auto"
//                  (omitted = unchanged); the tag is then
//                  byOption[engineOption].byLanguage[saved language].engineTag;
//                  rules: engineOptionEdit below (409 engine_changed /
//                  language_unsupported_by_engine, 400 invalid_profile)
// Responses (neutral strings only; NOTHING is written on any non-200):
//   200 BrowserVoiceView                      the saved state (a fresh read)
//   400 { error: "invalid_body" }             not JSON, a missing / unknown key, a wrong type, over 4 KB,
//                                             profile.engine / profile.model present
//   400 { error: "invalid_profile" }          refused by the shared tenant edit (lib/voice/voice-edit.ts)
//   401 { error: "Unauthorized" }             no session (vox route)
//   403 { error: "email_unverified" }         the verified gate (route.ts, before anything is read)
//   404 (empty body)                          not a vox account / not this account's agent / deleted / unknown
//   409 { error, view }                       error = "unreadable" | "engine_unresolved" | "engine_changed" | "stale"
//                                             | "language_unsupported_by_engine" (M3, switch on only);
//                                             unreadable = the stored own voice can't be read (garbage, a
//                                             future version): never overwritten, the fallback event reported;
//                                             view = the CURRENT saved state (the GET's body);
//                                             engine_changed = the engine OR its model changed
//   429 { error: "rate_limited" } + Retry-After   SAVE_LIMIT per account (DB limiter)
//   503 { error: "unavailable" }              the database / the limiter threw
//
// A switched-OFF agent (enabled = false, not deleted) is saved like any
// other (VP 07/12): the voice is ready when it is switched back on.
//
// The save:
//   - the engine is resolved by the call path's own resolution (the view:
//     connectorServedVoice / receptionistServedChoice); none → 409
//     engine_unresolved; its tag ≠ the body's → 409 engine_changed (the
//     screen showed another engine's / model's controls);
//   - ifMatch ≠ the stored voice_config's → 409 stale (another tab saved);
//   - the profile is applied over the SAVED voice: the agent's own (a stored
//     one the reader cannot read → 409 unreadable), else the account's (what the screen
//     showed): the FIRST save (ifMatch = the NULL constant) creates the
//     agent's own whole voice = the account's (engine "auto", model null: it
//     keeps following the account's engine and model, never pinned by a
//     tenant save) + the edit;
//   - the write is a compare-and-set on the stored voice_config: a save that
//     raced another lands as 409 stale, never over it.

import type { VoiceV2 } from "tamara-voice";
import type { OpenedStyles, StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { CallLanguage } from "tamara-voice";

import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import {
  engineTagFor,
  followingAccount,
  NULL_VOICE_CONFIG_IF_MATCH,
  servedKey,
  toBrowserView,
  voiceConfigIfMatch,
  type ConnectorVoiceView,
} from "@/lib/voice/connector-voice-view";
import { isStoredV2, readStoredVoice, storedVersion, storedVoiceRow } from "@/lib/voice/read";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";
import { ownerRefusal } from "@/lib/api/refusal";
import { applyConnectorVoiceEdit, applyOwnerVoiceKeys, applyTone, engineForEdit } from "@/lib/voice/voice-edit";
import { splitOwnerKeys } from "@/lib/voice/owner-voice-edit";
import { takeTone, type VoiceTone } from "@/lib/voice/tones";
import { voxOpenedTones } from "@/lib/voice/tones-switch";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";

export const CONNECTOR_VOICE_MAX_BODY_BYTES = 4096;

/** Saves per account (the DB limiter, lib/rate-limit-db.ts): 30 per 10 minutes; a global ceiling bounds the ledger. */
export const SAVE_LIMIT = {
  bucket: "connector_voice_save",
  windowMs: 10 * 60_000,
  perAccount: 30,
  global: 2000,
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_KEYS = ["engineTag", "ifMatch", "profile"];
/** M3 (VOX_ENGINE_CHOICE on, a vox account): the optional 4th key. */
const BODY_KEYS_WITH_OPTION = ["engineOption", "engineTag", "ifMatch", "profile"];
const OPTION_MAX = 64;


export type ConnectorVoiceTarget = {
  userId: string;
  connectorId: string;
  viewer: StyleViewer;
  /**
   * The ACCOUNT's site (users.site): the M3 fields reach a browser and
   * `engineOption` is accepted on "vox" only (toBrowserView). Absent = not vox.
   */
  site?: string | null;
};

export interface ConnectorVoiceDeps {
  /** A connector of `userId`, NOT deleted (switched off included): its stored voice_config; null = none. */
  connector(userId: string, connectorId: string): Promise<{ voiceConfig: unknown } | null>;
  /** loadConnectorVoiceView with these opened styles; null = not a live connector of the account. */
  view(userId: string, connectorId: string, viewer: StyleViewer, opened: OpenedStyles): Promise<ConnectorVoiceView | null>;
  /** The account's saved voice (what an agent without its own speaks), or null without agent settings. */
  accountVoice(userId: string): Promise<unknown | null>;
  /** The style controls opened to tenants (getStyleOpened: fail-closed, never throws). */
  opened(): Promise<OpenedStyles>;
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume(args: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }): Promise<RateLimitResult>;
  /**
   * Stores `next` iff the connector is still a non-deleted row of `userId`
   * whose voice_config equals `expected` (jsonb equality; null = NULL).
   * false = changed meanwhile or gone: nothing written.
   */
  write(userId: string, connectorId: string, expected: unknown, next: VoiceV2): Promise<boolean>;
  logError(userId: string, e: unknown): Promise<void>;
  /** M3's switch (default: voxEngineChoiceEnabled, read at request time). */
  engineChoiceOn?: () => boolean;
  /** The tones opened to this account (default: voxOpenedTones, read at request time). */
  tones?: (userId: string) => Promise<readonly VoiceTone[]>;
}

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
export const notFound = () => new Response(null, { status: 404, headers: NO_STORE });
/**
 * A 400 body: a tenant gets `fields` as neutral ids (lib/api/refusal.ts); an admin
 * viewer's bodies stay exactly as before (no `fields`).
 */
const voiceRefusal = (error: "invalid_profile" | "invalid_body", fields: string[], viewer: StyleViewer) =>
  viewer === "admin" ? { error } : ownerRefusal(error, fields, "tenant");
const unavailable = () => json({ error: "unavailable" }, 503);

export type VoiceSaveBody = { profile: Record<string, unknown>; engineTag: string; ifMatch: string; engineOption?: string };

/**
 * The body, or null (→ 400 invalid_body). `allowEngineOption` (M3: the
 * switch on AND a vox account): the optional 4th key `engineOption` (an
 * option key or "auto", a string of 1..64 chars); otherwise a 4th key is
 * refused exactly as today.
 */
export async function readVoiceSaveBody(req: Request, allowEngineOption = false, refused?: { fields: string[] }): Promise<VoiceSaveBody | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > CONNECTOR_VOICE_MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (Buffer.byteLength(text, "utf8") > CONNECTOR_VOICE_MAX_BODY_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  const keys = Object.keys(b).sort().join(",");
  const withOption = allowEngineOption && keys === BODY_KEYS_WITH_OPTION.join(",");
  if (keys !== BODY_KEYS.join(",") && !withOption) return null;
  const { profile, engineTag, ifMatch } = b;
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  // The engine and the model never come from the browser.
  if ("engine" in profile || "model" in profile) {
    // The paths the browser may not send (schema paths only).
    if (refused) refused.fields = ["engine" in profile ? "voice.engine" : "", "model" in profile ? "voice.advanced.model" : ""].filter(Boolean);
    return null;
  }
  if (typeof engineTag !== "string" || typeof ifMatch !== "string") return null;
  if (withOption) {
    const o = b.engineOption;
    if (typeof o !== "string" || o.length < 1 || o.length > OPTION_MAX) return null;
    return { profile: profile as Record<string, unknown>, engineTag, ifMatch, engineOption: o };
  }
  return { profile: profile as Record<string, unknown>, engineTag, ifMatch };
}

type EngineOptionEdit =
  | { ok: true; post: { engine: RealtimeProvider; model: string } | null; keys: Record<string, unknown> }
  | { ok: false; error: "engine_changed" | "language_unsupported_by_engine" | "invalid_profile" };

/** The saved language's key in the view's served maps (the call's own rule: a non-start language → "auto"). */
function savedLanguageKey(view: Partial<Pick<ConnectorVoiceView, "profile">>, profile: Record<string, unknown>): CallLanguage | "auto" {
  const language = profile.language;
  if (language && typeof language === "object" && !Array.isArray(language) && typeof (language as Record<string, unknown>).preferred === "string") {
    return servedKey((language as Record<string, unknown>).preferred);
  }
  return servedKey(view.profile?.language?.preferred);
}

/**
 * M3: the save's engine option (switch on, a vox account). `engineOption`
 * omitted = the agent's current option (unchanged; nothing added to the
 * profile), checked only when the save edits the language of an EXPLICIT
 * engine (decision 6's backstop). Otherwise:
 *   - an unknown option key (a stale screen) → 409 engine_changed;
 *   - decision 6: an explicit option that can't speak the saved language
 *     (the edited one, else the stored one, else the account's) → 409
 *     language_unsupported_by_engine, nothing written;
 *   - decision 7: a CHANGE to an explicit option without a voiceId → 400
 *     invalid_profile (the screen pre-selects the equivalent; a voice not
 *     offered on that engine is refused by the shared edit, 400 too);
 *   - post = the (engine, model) that option serves the saved language on
 *     (byOption[chosen].byLanguage[lang].engineTag is the tag to send);
 *   - keys: "auto" → engine "auto", model null (follows the account again);
 *     an explicit option → its engine + model; the current option → none.
 */
export function engineOptionEdit(
  view: Partial<Pick<ConnectorVoiceView, "profile" | "engineChoice" | "servedByOption" | "optionPairs">>,
  body: VoiceSaveBody,
): EngineOptionEdit {
  const ec = view.engineChoice;
  const byOption = view.servedByOption;
  if (!ec || !byOption) return body.engineOption === undefined ? { ok: true, post: null, keys: {} } : { ok: false, error: "engine_changed" };
  const lang = savedLanguageKey(view, body.profile);
  const chosen = body.engineOption ?? ec.current;
  if (chosen !== "auto" && !view.optionPairs?.[chosen]) return { ok: false, error: "engine_changed" };
  const served = byOption[chosen];
  if (!served) return { ok: false, error: "engine_changed" };
  if (body.engineOption === undefined) {
    // Unchanged option: a language edit on an explicit engine that can't speak it is refused.
    const editsLanguage = "language" in body.profile;
    if (chosen !== "auto" && editsLanguage && !served[lang]) return { ok: false, error: "language_unsupported_by_engine" };
    return { ok: true, post: null, keys: {} };
  }
  if (chosen !== "auto" && !served[lang]) return { ok: false, error: "language_unsupported_by_engine" };
  const post = served[lang] ?? served.auto;
  if (!post) return { ok: false, error: "engine_changed" };
  if (chosen === ec.current) return { ok: true, post, keys: {} };
  if (chosen === "auto") return { ok: true, post, keys: { engine: "auto", model: null } };
  if (typeof body.profile.voiceId !== "string") return { ok: false, error: "invalid_profile" };
  const pair = view.optionPairs![chosen];
  return { ok: true, post, keys: { engine: pair.engine, model: pair.model } };
}

// followingAccount lives with the view (it builds byLanguage over the same base the save edits).
export { followingAccount };

/** GET: the view (404 empty when not a live connector of the account). */
export async function getConnectorVoice(t: ConnectorVoiceTarget, deps: ConnectorVoiceDeps): Promise<Response> {
  if (!UUID.test(t.userId) || !UUID.test(t.connectorId)) return notFound();
  try {
    const view = await deps.view(t.userId, t.connectorId, t.viewer, await deps.opened());
    return view ? json(toBrowserView(view, t.site)) : notFound();
  } catch (e) {
    await deps.logError(t.userId, e).catch(() => {});
    return unavailable();
  }
}

/**
 * A save validated up to its write (prepareConnectorVoiceSave): `stored` is
 * the voice_config the edit was checked against (the compare-and-set's
 * expected value), `next` the voice to store. `stale()` answers today's 409
 * stale (a fresh view), `after()` today's 200 (a fresh view).
 */
export type ConnectorVoiceSavePlan = {
  stored: unknown;
  next: VoiceV2;
  stale(): Promise<Response>;
  after(): Promise<Response>;
};

/** PATCH: the save (see the header). */
export async function saveConnectorVoice(req: Request, t: ConnectorVoiceTarget, deps: ConnectorVoiceDeps): Promise<Response> {
  const prepared = await prepareConnectorVoiceSave(req, t, deps);
  if (!prepared.ok) return prepared.response;
  const plan = prepared.plan;
  try {
    if (!(await deps.write(t.userId, t.connectorId, plan.stored, plan.next))) return await plan.stale();
    return await plan.after();
  } catch (e) {
    await deps.logError(t.userId, e).catch(() => {});
    return unavailable();
  }
}

/**
 * Everything the save does BEFORE its write: the body, the rate limit, the
 * engine / stale / profile checks, the edit. A refusal is the exact response
 * the PATCH answers; ok = the plan the caller writes (deps.write, or the
 * one-request save's transaction: app/api/vox/connectors/[id]/save).
 */
export async function prepareConnectorVoiceSave(
  req: Request,
  t: ConnectorVoiceTarget,
  deps: ConnectorVoiceDeps,
): Promise<{ ok: true; plan: ConnectorVoiceSavePlan } | { ok: false; response: Response }> {
  const no = (response: Response) => ({ ok: false as const, response });
  const choiceOn = (deps.engineChoiceOn ?? voxEngineChoiceEnabled)();
  const refused: { fields: string[] } = { fields: [] };
  const read0 = await readVoiceSaveBody(req, choiceOn && t.site === "vox", refused);
  if (!read0) return no(json(voiceRefusal("invalid_body", refused.fields, t.viewer), 400));
  let body = read0;
  if (!UUID.test(t.userId) || !UUID.test(t.connectorId)) return no(notFound());
  try {
    const row = await deps.connector(t.userId, t.connectorId);
    if (!row) return no(notFound());

    // Counted before any work, atomically (a refused attempt counts too).
    const verdict = await deps.consume({ ...SAVE_LIMIT, accountId: t.userId });
    if (!verdict.ok) return no(json({ error: "rate_limited" }, 429, { "Retry-After": String(Math.max(1, verdict.retryAfterSec)) }));

    // One snapshot of the opened styles for the view AND the edit.
    const opened = await deps.opened();
    const current = () => deps.view(t.userId, t.connectorId, t.viewer, opened);
    const conflict = async (error: "unreadable" | "engine_unresolved" | "engine_changed" | "stale" | "language_unsupported_by_engine") => {
      const view = await current();
      return view ? json({ error, view: toBrowserView(view, t.site) }, 409) : notFound();
    };

    const view = await current();
    if (!view) return no(notFound());
    // The browser names the voice by its slug (#666): our catalogue id from here on, exactly
    // what the picker sent before (this save takes our ids only, never a stored engine voice
    // name). An unknown slug stays as sent: the shared edit refuses it (400 invalid_profile),
    // as it refuses an unknown id.
    body = { ...body, profile: withWireVoiceId(body.profile) };
    // A stored own voice the reader cannot read (garbage, a future version, a
    // v2 that fails its contract): never overwritten (VP 07/12). The reader
    // reports it (the deduped admin-only voice_contract_fallback event).
    const stored = row.voiceConfig ?? null;
    const read = stored === null ? null : readStoredVoice(stored, "connector_voice_save", storedVoiceRow("connector", null, { id: t.connectorId, userId: t.userId }));
    if (read && !(isStoredV2(read) || (read.version === 1 && read.v1 !== null && storedVersion(stored) === 1))) return no(await conflict("unreadable"));
    if (!view.engine || !view.model) return no(await conflict("engine_unresolved"));
    // The engine the NEXT call runs on: the edited language's served engine
    // (view.served: the call's own resolution per saved language), else
    // today's. The body's tag is the one the screen showed FOR THAT language
    // (byLanguage[language].engineTag; = engineTag when the language isn't edited).
    // M3: the engine option (switch on, vox): which option the save lands on and its profile keys.
    const choice = body.engineOption !== undefined || (choiceOn && t.site === "vox") ? engineOptionEdit(view, body) : null;
    if (choice && !choice.ok) {
      if (choice.error === "invalid_profile") return no(json(voiceRefusal("invalid_profile", ["voice.voiceId"], t.viewer), 400));
      return no(await conflict(choice.error));
    }
    const post = choice?.ok && choice.post ? choice.post : engineForEdit(view, body.profile)!;
    if (body.engineTag !== engineTagFor(post.engine, post.model)) return no(await conflict("engine_changed"));
    const ifMatch = stored === null ? NULL_VOICE_CONFIG_IF_MATCH : voiceConfigIfMatch(stored);
    if (body.ifMatch !== ifMatch) return no(await conflict("stale"));

    // The saved voice the edit applies over: the agent's own when the reader
    // reads it, else the account's (what its calls speak, what the screen showed).
    const saved = read ? stored : followingAccount(await deps.accountVoice(t.userId));
    if (saved == null) return no(await conflict("engine_unresolved"));

    // The owner keys (lib/voice/owner-voice-edit.ts) leave the profile here: the
    // shared tenant edit runs on the tenant keys exactly as before, then the
    // edited owner keys (only those) are merged over its result.
    const toned = takeTone(body.profile, t.site === "vox" && "tone" in body.profile ? await (deps.tones ?? voxOpenedTones)(t.userId) : []);
    if (!toned.ok) return no(json(voiceRefusal("invalid_profile", ["voice.style"], t.viewer), 400));
    const split = splitOwnerKeys(toned.profile);
    if (!split.ok) return no(json(voiceRefusal("invalid_profile", split.fields, t.viewer), 400));
    const profile = choice?.ok ? { ...split.tenant, ...choice.keys } : split.tenant;
    const edit = await applyConnectorVoiceEdit(saved, profile, post.engine, t.viewer, opened);
    if (!edit.ok) return no(json(voiceRefusal("invalid_profile", edit.fields, t.viewer), 400));
    const spoken = toned.tone ? await applyTone(edit.value, toned.tone) : edit.value;
    if (!spoken) return no(json(voiceRefusal("invalid_profile", ["voice.style"], t.viewer), 400));
    const next = split.owner ? await applyOwnerVoiceKeys(spoken.v2, split.owner) : spoken.v2;
    if (!next) return no(json(voiceRefusal("invalid_profile", [], t.viewer), 400));

    const plan: ConnectorVoiceSavePlan = {
      stored,
      next,
      stale: () => conflict("stale"),
      after: async () => {
        const after = await current();
        return after ? json(toBrowserView(after, t.site)) : notFound();
      },
    };
    return { ok: true, plan };
  } catch (e) {
    await deps.logError(t.userId, e).catch(() => {});
    return no(unavailable());
  }
}

export interface VoxConnectorVoiceDeps extends ConnectorVoiceDeps {
  /** The signed-in user (the session is site-scoped). */
  session(): Promise<{ userId: string } | null>;
  /** users.site of the account, or null. */
  accountSite(userId: string): Promise<string | null>;
}

/** The vox entry: a session (401), a vox account (else 404), viewer "tenant" (never from the client). */
export async function voxConnectorVoice(req: Request, method: "GET" | "PATCH", connectorId: string, deps: VoxConnectorVoiceDeps): Promise<Response> {
  let userId: string;
  try {
    const session = await deps.session();
    if (!session) return json({ error: "Unauthorized" }, 401);
    userId = session.userId;
    if ((await deps.accountSite(userId)) !== "vox") return notFound();
  } catch (e) {
    await deps.logError("", e).catch(() => {});
    return unavailable();
  }
  const t: ConnectorVoiceTarget = { userId, connectorId: connectorId.toLowerCase(), viewer: "tenant", site: "vox" };
  return method === "GET" ? getConnectorVoice(t, deps) : saveConnectorVoice(req, t, deps);
}
