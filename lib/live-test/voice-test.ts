// POST /api/vox/mic-session — the vox "Tester au micro" (voice module M4):
// opens a 2-minute browser session with the connector's agent, voiced by the
// UNSAVED profile being edited. SERVER-ONLY. Every I/O is injected: the route
// wires the real ones (lib/live-test/voice-test-deps.ts), tests inject fakes
// and sign with dummy keys.
//
// Ships INERT: VOX_MIC_TEST unset → 404 (the worker must honour the
// "voice_test" source before a session may start).
//
// Request (JSON, at most 4 KB): { connectorId: uuid, profile: object }
//   `profile` = the tenant keys being edited (tamara-voice TENANT_VOICE_KEYS:
//   voiceId, style, language, engine, model).
// Responses (neutral strings only: no supplier name, no raw error):
//   200 { url, token, roomName, identity, maxSeconds }
//   401 { error: "Unauthorized" }        no session
//   404 { error: "not_found" }           switch off, not a vox account, no
//                                        such live connector OF THIS ACCOUNT
//   400 { error: "invalid_body" }        not JSON / not { connectorId, profile } exactly
//   400 { error: "invalid_profile" }     the profile refused by the module's
//                                        contract (unknown or admin key, free
//                                        text, a voice or model outside the
//                                        lists, a wrong type): NO token
//   409 { error: "not_testable" }        the account has no agent settings
//   500 { error: "not_configured" }      signer not configured
//   429 { error: "rate_limited", scope: "account" | "global" } + Retry-After
//                                        the microphone test's own limits
//   429 { error: "rate_limited", scope: "agent" } + Retry-After
//                                        a "voice" connector: the account's ONE
//                                        budget for reaching its own agent, shared
//                                        with the connector "Tester"
//   503 { error: "unavailable" }         limiter down (fails closed)
//
// SECURITY (the design): the profile is validated by tamara-voice's
// applyTenantVoiceEdit over the SAVED voice; a refused profile starts no
// session (the saved one or nothing, never a partial one). Nothing else from
// the browser reaches the session: the token's metadata is built here.

import type { LiveTestTokenResponse } from "@/lib/live-test/handler";
import {
  VOICE_TEST_BUCKET,
  VOICE_TEST_DAY_BUCKET,
  VOICE_TEST_DAY_GLOBAL_LIMIT,
  VOICE_TEST_DAY_PER_ACCOUNT_LIMIT,
  VOICE_TEST_DAY_WINDOW_MS,
  VOICE_TEST_GLOBAL_LIMIT,
  VOICE_TEST_MAX_SECONDS,
  VOICE_TEST_PER_ACCOUNT_LIMIT,
  VOICE_TEST_WINDOW_MS,
  type VoiceTestError,
} from "@/lib/live-test/policy";
import { AGENT_REACH_LIMIT } from "@/lib/connectors/agent-reach-policy";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";

// tamara-voice v0.3.0 exports an "import" condition only: a static import
// cannot be required by the web's tsx (CJS) test runner, so it is loaded
// with a dynamic import (the bundler resolves it the same way).
const voiceModule = () => import("tamara-voice");

export const VOICE_TEST_MAX_BODY_BYTES = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The switch: ONE reader. "on" (any case) turns the route on; anything else = off. */
export function voxMicTestEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.VOX_MIC_TEST ?? "").trim().toLowerCase() === "on";
}

export interface VoiceTestConsumeArgs {
  bucket: string;
  accountId: string;
  windowMs: number;
  perAccount: number;
  global: number;
}

/** The limits in the order they are consumed (the shared agent budget last, only for a "voice" connector). */
export const VOICE_TEST_LIMITS = {
  hour: { bucket: VOICE_TEST_BUCKET, windowMs: VOICE_TEST_WINDOW_MS, perAccount: VOICE_TEST_PER_ACCOUNT_LIMIT, global: VOICE_TEST_GLOBAL_LIMIT },
  day: {
    bucket: VOICE_TEST_DAY_BUCKET,
    windowMs: VOICE_TEST_DAY_WINDOW_MS,
    perAccount: VOICE_TEST_DAY_PER_ACCOUNT_LIMIT,
    global: VOICE_TEST_DAY_GLOBAL_LIMIT,
  },
  agent: AGENT_REACH_LIMIT,
} as const;

export interface VoiceTestDeps {
  env: Record<string, string | undefined>;
  /** The signed-in user (the session is site-scoped: a vox cookie reads only vox accounts). */
  session(): Promise<{ userId: string; email: string | null } | null>;
  /** users.site of the session's account, or null. */
  accountSite(userId: string): Promise<string | null>;
  /** A LIVE connector of `userId` (deleted_at null), else null. */
  findConnector(connectorId: string, userId: string): Promise<{ id: string; mode: string; voiceConfig: unknown } | null>;
  /** The account's saved voice (what a connector without its own voice uses), or null without agent settings. */
  accountVoice(userId: string): Promise<unknown | null>;
  configured(): boolean;
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume(args: VoiceTestConsumeArgs): Promise<RateLimitResult>;
  /** Signs the room token (lib/live-test/mint.ts mintVoiceTestToken). */
  mint(input: { userId: string; email: string | null; connectorId: string; profile: Record<string, unknown> }): Promise<LiveTestTokenResponse>;
  logLimiterError(userId: string, e: unknown): Promise<void>;
}

const fail = (error: VoiceTestError, status: number, extra: Record<string, unknown> = {}, retryAfterSec?: number) =>
  Response.json(
    { error, ...extra },
    { status, headers: { "cache-control": "no-store", ...(retryAfterSec ? { "Retry-After": String(Math.max(1, retryAfterSec)) } : {}) } },
  );

async function readBody(req: Request): Promise<{ connectorId: string; profile: unknown } | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > VOICE_TEST_MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (Buffer.byteLength(text, "utf8") > VOICE_TEST_MAX_BODY_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const b = v as Record<string, unknown>;
  const keys = Object.keys(b);
  if (keys.length !== 2 || !("connectorId" in b) || !("profile" in b)) return null;
  if (typeof b.connectorId !== "string" || !UUID.test(b.connectorId)) return null;
  return { connectorId: b.connectorId.toLowerCase(), profile: b.profile };
}

/**
 * The tenant keys of an ACCEPTED profile, rebuilt key by key (a JSON copy of
 * each value): what goes into the signed metadata. Nothing outside
 * TENANT_VOICE_KEYS can be in it; applyTenantVoiceEdit already refused any
 * other key, so this is the accepted body itself.
 */
export function tenantProfileOf(accepted: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    if (k in accepted && accepted[k] !== undefined) out[k] = JSON.parse(JSON.stringify(accepted[k]));
  }
  return out;
}

export async function handleVoiceTestSession(req: Request, deps: VoiceTestDeps): Promise<Response> {
  if (!voxMicTestEnabled(deps.env)) return fail("not_found", 404);

  const session = await deps.session();
  if (!session) return fail("Unauthorized", 401);
  const userId = session.userId;
  if ((await deps.accountSite(userId)) !== "vox") return fail("not_found", 404);

  const body = await readBody(req);
  if (!body) return fail("invalid_body", 400);

  // The tenant's OWN live connector: another account's id reads as absent.
  const connector = await deps.findConnector(body.connectorId, userId);
  if (!connector) return fail("not_found", 404);

  const { applyTenantVoiceEdit, TENANT_VOICE_KEYS } = await voiceModule();
  // The saved voice the profile is applied over: the connector's own when it
  // has one the contract reads, else the account's (lib/connectors/voice-choice.ts).
  let stored: unknown = connector.voiceConfig;
  if (stored == null || !applyTenantVoiceEdit(stored, {}).ok) {
    stored = await deps.accountVoice(userId);
    if (stored == null || !applyTenantVoiceEdit(stored, {}).ok) return fail("not_testable", 409);
  }

  // The module's contract decides; its message is not sent (neutral code only).
  const profile = body.profile;
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return fail("invalid_profile", 400);
  if (!applyTenantVoiceEdit(stored, profile).ok) return fail("invalid_profile", 400);
  const accepted = tenantProfileOf(profile as Record<string, unknown>, TENANT_VOICE_KEYS);

  if (!deps.configured()) return fail("not_configured", 500);

  // Counted BEFORE signing, atomically. A "voice" connector's session reaches
  // the customer's agent: it also takes from the ONE agent budget.
  const steps: Array<{ limit: Omit<VoiceTestConsumeArgs, "accountId">; agent: boolean }> = [
    { limit: VOICE_TEST_LIMITS.hour, agent: false },
    { limit: VOICE_TEST_LIMITS.day, agent: false },
    ...(connector.mode === "voice" ? [{ limit: VOICE_TEST_LIMITS.agent, agent: true }] : []),
  ];
  try {
    for (const { limit, agent } of steps) {
      const verdict = await deps.consume({ ...limit, accountId: userId });
      if (!verdict.ok) return fail("rate_limited", 429, { scope: agent ? "agent" : verdict.scope }, verdict.retryAfterSec);
    }
  } catch (e) {
    await deps.logLimiterError(userId, e).catch(() => {});
    return fail("unavailable", 503);
  }

  const minted = await deps.mint({ userId, email: session.email, connectorId: connector.id, profile: accepted });
  return Response.json({ ...minted, maxSeconds: VOICE_TEST_MAX_SECONDS }, { headers: { "cache-control": "no-store" } });
}
