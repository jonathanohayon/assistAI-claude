// The « Voix et style » GET + SAVE of one connector (an agent of the
// account). SERVER-ONLY. Every I/O is injected: the routes wire the real ones
// (lib/voice/connector-voice-deps.ts), tests inject fakes or the real DB deps.
//
// Routes:
//   GET / PATCH /api/vox/connectors/[id]/voice                 the tenant (vox account only), viewer "tenant"
//   GET / PATCH /api/admin/users/[userId]/connectors/[id]/voice an admin on a tenant's agent, viewer "admin"
//
// GET → 200 ConnectorVoiceView (lib/voice/connector-voice-view.ts), with the
// style controls opened to tenants read NOW (getStyleOpened; never from the
// client).
//
// What the BROWSER receives (the GET, every PATCH 200 and every 409 `view`)
// is toBrowserView(view): no engine, no model, no supplier word; the engine
// the screen was built for travels as an opaque `engineTag` (engineTagFor:
// sha256 of the resolved engine + model, not a secret).
//
// PATCH body EXACTLY { profile, engineTag, ifMatch } (JSON, at most 4 KB):
//   profile    the tenant keys being edited: voiceId (our catalogue id), style,
//              language; NEVER engine / model (present → 400 invalid_body;
//              omitted = the stored values kept)
//   engineTag  the view's `engineTag` (the engine + model the screen showed)
//   ifMatch    the view's `ifMatch` (NULL_VOICE_CONFIG_IF_MATCH: no own voice yet)
// Responses (neutral strings only; NOTHING is written on any non-200):
//   200 BrowserVoiceView                      the saved state (a fresh read)
//   400 { error: "invalid_body" }             not JSON, a missing / unknown key, a wrong type, over 4 KB,
//                                             profile.engine / profile.model present
//   400 { error: "invalid_profile" }          refused by the shared tenant edit (lib/voice/voice-edit.ts)
//   401 { error: "Unauthorized" }             no session (vox route)
//   403 { error: "email_unverified" }         the verified gate (route.ts, before anything is read)
//   404 (empty body)                          not a vox account / not this account's agent / deleted / unknown
//   409 { error, view }                       error = "engine_unresolved" | "engine_changed" | "stale";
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
//   - the profile is applied over the SAVED voice: the agent's own when the
//     stored-voice reader reads it, else the account's (what the screen
//     showed): the FIRST save (ifMatch = the NULL constant) creates the
//     agent's own whole voice = the account's (engine "auto": it keeps
//     following the account's engine, never pinned by a tenant save) + the edit;
//   - the write is a compare-and-set on the stored voice_config: a save that
//     raced another lands as 409 stale, never over it.

import type { VoiceV2 } from "tamara-voice";
import type { OpenedStyles, StyleViewer } from "tamara-voice/ui-core/voice-style";

import { createHash } from "node:crypto";

import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import type { ConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { NULL_VOICE_CONFIG_IF_MATCH, voiceConfigIfMatch } from "@/lib/voice/connector-voice-view";
import { readStoredVoice, storedVoiceRow } from "@/lib/voice/read";
import { applyConnectorVoiceEdit } from "@/lib/voice/voice-edit";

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

// ── TEMPORARY local copies: #583 (lib/voice/connector-voice-view.ts) ships
// engineTagFor / toBrowserView / BrowserVoiceView; on that merge these are
// DELETED in favour of its exports (never two versions).
/** The opaque tag of the engine + model the calls run on: first 12 hex of sha256("engine:<e>|model:<m>"). */
export function engineTagFor(engine: string, model: string): string {
  return createHash("sha256").update(`engine:${engine}|model:${model}`).digest("hex").slice(0, 12);
}
/** The server's full view + the engine's tag (null = unresolved). */
export type FullVoiceView = ConnectorVoiceView & { engineTag: string | null };
/** What the browser receives: the view without the engine, profile.engine or profile.model. */
export type BrowserVoiceView = Omit<FullVoiceView, "engine" | "profile"> & { profile: Omit<NonNullable<ConnectorVoiceView["profile"]>, "engine" | "model"> | null };
export function toBrowserView(view: FullVoiceView): BrowserVoiceView {
  const { engine: _engine, profile, ...rest } = view;
  void _engine;
  if (!profile) return { ...rest, profile: null };
  const { engine: _e, model: _m, ...tenant } = profile;
  void _e;
  void _m;
  return { ...rest, profile: tenant };
}
// ── end of the temporary copies ──

export type ConnectorVoiceTarget = { userId: string; connectorId: string; viewer: StyleViewer };

export interface ConnectorVoiceDeps {
  /** A connector of `userId`, NOT deleted (switched off included): its stored voice_config; null = none. */
  connector(userId: string, connectorId: string): Promise<{ voiceConfig: unknown } | null>;
  /** loadConnectorVoiceView with these opened styles; null = not a live connector of the account. */
  view(userId: string, connectorId: string, viewer: StyleViewer, opened: OpenedStyles): Promise<FullVoiceView | null>;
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
}

const NO_STORE = { "cache-control": "no-store" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
export const notFound = () => new Response(null, { status: 404, headers: NO_STORE });
const unavailable = () => json({ error: "unavailable" }, 503);

/** The body, or null (→ 400 invalid_body). */
export async function readVoiceSaveBody(req: Request): Promise<{ profile: Record<string, unknown>; engineTag: string; ifMatch: string } | null> {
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
  if (Object.keys(b).sort().join(",") !== BODY_KEYS.join(",")) return null;
  const { profile, engineTag, ifMatch } = b;
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  // The engine and the model never come from the browser.
  if ("engine" in profile || "model" in profile) return null;
  if (typeof engineTag !== "string" || typeof ifMatch !== "string") return null;
  return { profile: profile as Record<string, unknown>, engineTag, ifMatch };
}

/**
 * The account's voice as the base of an agent's FIRST own voice: its engine
 * is "auto" (the agent keeps following the account's engine, as an agent
 * created with a voice does; the account's voice names the account's engine,
 * which would otherwise PIN the agent to it). Everything else as stored.
 */
function followingAccount(accountVoice: unknown): unknown {
  if (!accountVoice || typeof accountVoice !== "object" || Array.isArray(accountVoice)) return accountVoice ?? null;
  return { ...(accountVoice as Record<string, unknown>), engine: "auto" };
}

/** GET: the view (404 empty when not a live connector of the account). */
export async function getConnectorVoice(t: ConnectorVoiceTarget, deps: ConnectorVoiceDeps): Promise<Response> {
  if (!UUID.test(t.userId) || !UUID.test(t.connectorId)) return notFound();
  try {
    const view = await deps.view(t.userId, t.connectorId, t.viewer, await deps.opened());
    return view ? json(toBrowserView(view)) : notFound();
  } catch (e) {
    await deps.logError(t.userId, e).catch(() => {});
    return unavailable();
  }
}

/** PATCH: the save (see the header). */
export async function saveConnectorVoice(req: Request, t: ConnectorVoiceTarget, deps: ConnectorVoiceDeps): Promise<Response> {
  const body = await readVoiceSaveBody(req);
  if (!body) return json({ error: "invalid_body" }, 400);
  if (!UUID.test(t.userId) || !UUID.test(t.connectorId)) return notFound();
  try {
    const row = await deps.connector(t.userId, t.connectorId);
    if (!row) return notFound();

    // Counted before any work, atomically (a refused attempt counts too).
    const verdict = await deps.consume({ ...SAVE_LIMIT, accountId: t.userId });
    if (!verdict.ok) return json({ error: "rate_limited" }, 429, { "Retry-After": String(Math.max(1, verdict.retryAfterSec)) });

    // One snapshot of the opened styles for the view AND the edit.
    const opened = await deps.opened();
    const current = () => deps.view(t.userId, t.connectorId, t.viewer, opened);
    const conflict = async (error: "engine_unresolved" | "engine_changed" | "stale") => {
      const view = await current();
      return view ? json({ error, view: toBrowserView(view) }, 409) : notFound();
    };

    const view = await current();
    if (!view) return notFound();
    if (!view.engine || !view.engineTag) return conflict("engine_unresolved");
    if (body.engineTag !== view.engineTag) return conflict("engine_changed");
    const stored = row.voiceConfig ?? null;
    const ifMatch = stored === null ? NULL_VOICE_CONFIG_IF_MATCH : voiceConfigIfMatch(stored);
    if (body.ifMatch !== ifMatch) return conflict("stale");

    // The saved voice the edit applies over: the agent's own when the reader
    // reads it, else the account's (what its calls speak, what the screen showed).
    const own = stored !== null && readStoredVoice(stored, "connector_voice_save", storedVoiceRow("connector", null, { id: t.connectorId, userId: t.userId })).v1 !== null;
    const saved = own ? stored : followingAccount(await deps.accountVoice(t.userId));
    if (saved == null) return conflict("engine_unresolved");

    const edit = await applyConnectorVoiceEdit(saved, body.profile, view.engine, t.viewer, opened);
    if (!edit.ok) return json({ error: "invalid_profile" }, 400);

    if (!(await deps.write(t.userId, t.connectorId, stored, edit.value.v2))) return conflict("stale");
    const after = await current();
    return after ? json(toBrowserView(after)) : notFound();
  } catch (e) {
    await deps.logError(t.userId, e).catch(() => {});
    return unavailable();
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
  const t: ConnectorVoiceTarget = { userId, connectorId: connectorId.toLowerCase(), viewer: "tenant" };
  return method === "GET" ? getConnectorVoice(t, deps) : saveConnectorVoice(req, t, deps);
}
