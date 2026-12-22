// POST /api/vox/mic-session — the vox "Tester au micro" (voice module M4):
// opens a 2-minute browser session with the connector's agent, voiced by the
// UNSAVED profile being edited. SERVER-ONLY. Every I/O is injected: the route
// wires the real ones (lib/live-test/voice-test-deps.ts), tests inject fakes
// and sign with dummy keys.
//
// Ships INERT: VOX_MIC_TEST unset → 404. Turn it on only once the worker
// honours the "voice_test" source (worker #76: the session is a calls row
// marked is_test, #574) and both sides read the v2 voice (tamara-voice
// >= v0.4.0). This route itself writes no call.
//
// Request (JSON, at most 4 KB): { connectorId: uuid, profile: object }
//   `profile` = the keys being edited, as the « Voix et style » save sends them
//   (voiceId as the voice's SLUG, issue #666, mapped to OUR catalogue id here by
//   lib/voice/voice-slugs.ts; our id itself still taken for one release; style,
//   language); never engine / model.
//   Validated by THE shared tenant voice edit (lib/voice/voice-edit.ts, via
//   lib/live-test/voice-test-profile.ts): what you test is what you save.
// Responses (neutral strings only: no supplier name, no raw error):
//   200 { url, token, roomName, identity, maxSeconds, engineNames? }
//                                        engineNames: the engines' public names by the worker's code, only while
//                                        the engine choice is on (lib/voice/test-engine-names.ts)
//   401 { error: "Unauthorized" }        no session
//   404 { error: "not_found" }           switch off, not a vox account, no
//                                        such live connector OF THIS ACCOUNT
//   400 { error: "invalid_body" }        not JSON / not { connectorId, profile } exactly
//   400 { error: "invalid_profile" }     the profile refused by the shared edit
//                                        (unknown or admin key, engine / model,
//                                        free text, a voice the picker doesn't
//                                        offer, a wrong type, a style control
//                                        not shown on the engine): NO token, nothing counted
//   403 { error: "trial_ended" | "trial_not_started" | "subscription_expired" }
//                                        the account's calls are refused (THE
//                                        calls' own gate, lib/live-test/
//                                        account-gate.ts): no token, nothing counted
//   409 { error: "connector_off" }       the connector is switched off (a call
//                                        would not reach it): no token, nothing counted
//   409 { error: "not_testable" }        no saved voice to apply over (no agent
//                                        settings, an own voice the reader can't
//                                        read) or the calls' engine unresolved
//   500 { error: "not_configured" }      signer not configured
//   429 { error: "rate_limited", scope: "account" | "global", limit: "hour" | "day" | "global" } + Retry-After
//                                        the microphone test's own limits
//   429 { error: "rate_limited", scope: "agent", limit: "agent" | "global" } + Retry-After
//                                        the account's ONE budget for anything
//                                        that CAN reach its own agent (a session
//                                        of a "voice" OR "lead" connector),
//                                        shared with the connector "Tester"
//                                        Several limits reached: the one that frees up LAST. A refused
//                                        test costs nothing: what the other limits counted is given back.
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
  type TestAccountError,
  type VoiceTestError,
  type VoiceTestLimitName,
} from "@/lib/live-test/policy";
import { testMarkerProfile, testVoiceEdit, type TestEditDeps } from "@/lib/live-test/voice-test-profile";
import { AGENT_REACH_LIMIT } from "@/lib/connectors/agent-reach-policy";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";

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

/** The limits in the order they are consumed (the shared agent budget last: every connector CAN reach its agent). */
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
  findConnector(connectorId: string, userId: string): Promise<{ id: string; mode: string; enabled: boolean; voiceConfig: unknown } | null>;
  /** The calls' own account gate (lib/live-test/account-gate.ts); null = the account's calls are served. */
  accountRefusal(userId: string): Promise<TestAccountError | null>;
  /** The voice edit's inputs (the save's: engine, account voice, opened styles; the shared core). */
  edit: TestEditDeps;
  configured(): boolean;
  /** The engines' public names by code; null / absent = none sent (lib/voice/test-engine-names.ts). */
  engineNames?(): Record<string, string> | null;
  /** consumeRateLimit (lib/rate-limit-db.ts), its ok result carrying `at` (withAt), the key of a refund. */
  consume(args: VoiceTestConsumeArgs): Promise<RateLimitResult>;
  /** refundRateLimit (lib/rate-limit-db.ts): gives one accepted attempt back. */
  refund(args: { bucket: string; accountId: string; at: number }): Promise<unknown>;
  /** Signs the room token (lib/live-test/mint.ts mintVoiceTestToken). */
  mint(input: { userId: string; email: string | null; connectorId: string; profile: Record<string, unknown> }): Promise<LiveTestTokenResponse>;
  logLimiterError(userId: string, e: unknown): Promise<void>;
  /** An EVENT when one of the ACCOUNT's limits refuses a session: which one, nothing else. */
  logLimitReached(userId: string, limit: Exclude<VoiceTestLimitName, "global">): Promise<void>;
  /** An EVENT (no alert e-mail) when a GLOBAL cap refuses a session (the VP's rule). */
  logGlobalCap(userId: string, bucket: string): Promise<void>;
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
  // The account first: with the trial over, nothing done to the agent would
  // make the test start (the session's config is refused, the worker hangs up).
  const refused = await deps.accountRefusal(userId);
  if (refused) return fail(refused, 403);
  // Then the agent's guard (the call config ignores the override for it too): a
  // switched-off connector is never tested.
  if (!connector.enabled) return fail("connector_off", 409);

  // THE shared tenant voice edit (the save's core and inputs, also run by the
  // call config for this session); its reason is not sent (neutral code only).
  const edited = await testVoiceEdit(userId, connector.id, connector.voiceConfig, withWireVoiceId(body.profile), deps.edit);
  if (!edited.ok) return edited.reason === "not_testable" ? fail("not_testable", 409) : fail("invalid_profile", 400);
  const applied = edited.value;

  if (!deps.configured()) return fail("not_configured", 500);

  // Counted BEFORE signing, atomically. Every connector's session CAN reach
  // the customer's agent ("voice": every turn; "lead": as Tamara's tool), so
  // it also takes from the ONE agent budget (the VP's rule). Every limit is
  // asked, so the time given is the LAST one to free up; a refused test gives
  // back what the others counted (clicking again must not use up the day).
  const taken: Array<{ bucket: string; at: number }> = [];
  const giveBack = () => Promise.allSettled(taken.map((t) => deps.refund({ ...t, accountId: userId })));
  let refusal: { name: "hour" | "day" | "agent"; bucket: string; verdict: Extract<RateLimitResult, { ok: false }> } | null = null;
  try {
    for (const name of ["hour", "day", "agent"] as const) {
      const limit = VOICE_TEST_LIMITS[name];
      const verdict = await deps.consume({ ...limit, accountId: userId });
      if (verdict.ok) {
        if (verdict.at !== undefined) taken.push({ bucket: limit.bucket, at: verdict.at });
      } else if (!refusal || verdict.retryAfterSec > refusal.verdict.retryAfterSec) refusal = { name, bucket: limit.bucket, verdict };
    }
  } catch (e) {
    await giveBack();
    await deps.logLimiterError(userId, e).catch(() => {});
    return fail("unavailable", 503);
  }
  if (refusal) {
    const { name, bucket, verdict } = refusal;
    await giveBack();
    const global = verdict.scope === "global";
    await (global ? deps.logGlobalCap(userId, bucket) : deps.logLimitReached(userId, name)).catch(() => {});
    return fail("rate_limited", 429, { scope: name === "agent" ? "agent" : verdict.scope, limit: global ? "global" : name }, verdict.retryAfterSec);
  }

  // M3: the marker carries the draft engine option (never engine / model); no option → today's tenant keys.
  const minted = await deps.mint({ userId, email: session.email, connectorId: connector.id, profile: testMarkerProfile(applied) });
  const engineNames = deps.engineNames?.() ?? null;
  return Response.json({ ...minted, maxSeconds: VOICE_TEST_MAX_SECONDS, ...(engineNames ? { engineNames } : {}) }, { headers: { "cache-control": "no-store" } });
}
