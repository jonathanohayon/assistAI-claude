// POST /api/live-test/token (and the deprecated alias) — the handler, with
// every I/O injected: the route wires the real ones (lib/live-test/deps.ts),
// tests inject fakes, so no test ever signs with real credentials.
//
// Responses (neutral strings only: no supplier name, no configuration name,
// no raw error):
//   200 { url, token, roomName, identity, maxSeconds? }  maxSeconds = the real session cap
//   401 { error: "Unauthorized" }            no session
//   403 { error: "Forbidden" }               ?asUserId by a non-admin
//   403 { error: "plan_feature_required", feature: "outbound_campaigns" }
//                                            agentId without the call-centre plan
//   403 { error: "trial_ended" | "trial_not_started" | "subscription_expired" }
//                                            the tenant's calls are refused (THE
//                                            calls' own gate, lib/live-test/
//                                            account-gate.ts): nothing counted or signed
//   429 { error: "rate_limited", scope: "account" | "global" } + Retry-After
//   500 { error: "not_configured" }          signer not configured
//   503 { error: "unavailable" }             limiter unavailable (fails closed)
//
// Optional `profile` (the reception panel's UNSAVED draft, « test what you
// see », lib/live-test/reception-draft.ts): the vox mic test's draft shape
// { voiceId?, style?: { speed? } }. Absent → everything above, byte for byte.
// Present → validated by THE reception save's gate in DRY RUN (nothing is
// stored), BEFORE anything is counted or signed:
//   400 / 403 { error, fields }              exactly the save's refusal (and
//                                            warmth / emotion / language:
//                                            "not served on this line")
//   400 { error: "invalid_voice_config", fields: ["profile: reception only"] }
//                                            with an outbound agentId
//   409 { error: "not_testable" }            no agent settings to test over
// then a voice_test token (lib/live-test/mint.ts mintReceptionDraftToken),
// TTL = the account's cap + the join margin; `maxSeconds` = that cap.

import { NextResponse, type NextRequest } from "next/server";

import { liveTestMaxSeconds } from "@/lib/live-test/max-seconds";
import { draftRefusal, VOICE_TEST_JOIN_MARGIN_SEC, type LiveTestError, type TestAccountError } from "@/lib/live-test/policy";
import { planReceptionDraft, receptionDraftActor } from "@/lib/live-test/reception-draft";
import type { InboundColumns } from "@/lib/voice/reception-v2-write";
import type { RateLimitResult, RateLimitScope } from "@/lib/rate-limit-db-core";

export interface LiveTestTokenResponse {
  url: string;
  token: string;
  roomName: string;
  identity: string;
  /** The session's real time limit in seconds (reception tests; absent when it could not be resolved). */
  maxSeconds?: number;
}

export interface LiveTestDeps {
  /** The signed-in user (NextAuth session), or null. */
  session(): Promise<{ userId: string; email: string | null } | null>;
  /** True when the signer has its url + credentials. */
  configured(): boolean;
  /** Admin scoping (resolveScopeUserId). */
  resolveScope(sessionUserId: string, asUserId: string | null): Promise<{ userId: string } | { forbidden: true }>;
  /**
   * Plan gate for testing an OUTBOUND agent (lib/campaigns/plan-gate.ts,
   * outboundCampaignsGate): the 403 to send, or null when allowed.
   */
  outboundGate(): Promise<NextResponse | null>;
  /**
   * The gate this test's session config applies to the tenant the token is
   * FOR (lib/live-test/account-gate.ts), of the outbound agent `agentId`, or
   * inbound (null). Its answer null = served.
   */
  accountRefusal(userId: string, agentId: string | null): Promise<TestAccountError | "opening_unavailable" | null>;
  /** Counts the attempt for this account (consumeRateLimit, bucket "live_test"). */
  claim(userId: string): Promise<RateLimitResult>;
  /** The outbound agent's id if it belongs to `userId`, else null; or that it is tested in the call-centres app only. */
  findOutboundAgent(agentId: string, userId: string): Promise<string | null | { managedInApp: true }>;
  /** Signs the room token (lib/live-test/mint.ts). */
  mint(input: { userId: string; email: string | null; testAgentId: string | null }): Promise<LiveTestTokenResponse>;
  /**
   * The session's real time limit in seconds (lib/live-test/max-seconds.ts).
   * Optional and fail-open: a throw omits the field, never fails the token.
   */
  maxSeconds?(userId: string, testAgentId: string | null): Promise<number>;
  /**
   * The reception draft test's inputs (one read of agent_configs + the
   * account's role); null = no agent settings. Only called with a `profile`.
   */
  receptionDraftRow?(userId: string): Promise<{ voiceConfig: unknown; columns: InboundColumns; role: string | null } | null>;
  /** Signs the reception draft's voice_test token (lib/live-test/mint.ts mintReceptionDraftToken). */
  mintReceptionDraft?(input: { userId: string; email: string | null; profile: Record<string, unknown>; ttlSec: number }): Promise<LiveTestTokenResponse>;
  /** Server-side log of a limiter failure (no response detail). */
  logLimiterError(userId: string, e: unknown): Promise<void>;
}

/** The draft test's refusals: a listed neutral code + schema paths only (policy.ts draftRefusal). */
const failDraft = (status: number, body: unknown) => NextResponse.json(draftRefusal(body), { status });

const fail = (error: LiveTestError | TestAccountError, status: number, scope?: RateLimitScope, retryAfterSec?: number) =>
  NextResponse.json(scope ? { error, scope } : { error }, {
    status,
    headers: retryAfterSec ? { "Retry-After": String(retryAfterSec) } : undefined,
  });

export async function handleLiveTestToken(req: NextRequest, deps: LiveTestDeps): Promise<NextResponse> {
  const session = await deps.session();
  if (!session) return fail("Unauthorized", 401);

  // Optional body: empty = test the scoped tenant's inbound agent.
  // asUserId: admins may test another tenant (403 otherwise).
  const body = (await req.json().catch(() => ({}))) as { asUserId?: string; agentId?: string; profile?: unknown };
  const scope = await deps.resolveScope(session.userId, body.asUserId ?? null);
  if ("forbidden" in scope) return fail("Forbidden", 403);
  const userId = scope.userId;
  const wantsAgent = typeof body.agentId === "string" && !!body.agentId;

  // Testing an OUTBOUND agent is part of the outbound call centre: same plan
  // gate as the campaigns / outbound-agents API (admins bypass). Checked
  // before the signer config so the refusal doesn't depend on the env.
  if (wantsAgent) {
    const planGate = await deps.outboundGate();
    if (planGate) return planGate;
  }
  // The account's own state, before anything is counted or signed: with the
  // trial over, the session's config is refused and the test can never start.
  const refused = await deps.accountRefusal(userId, wantsAgent ? (body.agentId as string) : null);
  // An agent of the call-centres app has its own answer first, as at a campaign's start and test call.
  if (refused === "opening_unavailable") {
    const agent = await deps.findOutboundAgent(body.agentId as string, userId);
    if (agent && typeof agent === "object") return fail("managed_in_app", 409);
  }
  if (refused) return fail(refused, refused === "opening_unavailable" ? 409 : 403);
  // The reception DRAFT test: validated before the signer config and before
  // anything is counted (a refused draft costs nothing). No profile → today.
  const wantsDraft = !!body && typeof body === "object" && "profile" in body;
  if (wantsDraft) return handleReceptionDraft(session, userId, body.profile, wantsAgent, deps);
  if (!deps.configured()) return fail("not_configured", 500);

  // Live test of an OUTBOUND agent: only one that belongs to the scoped tenant,
  // and not one of the call-centres app (refused before anything is counted).
  const testAgentId = wantsAgent ? await deps.findOutboundAgent(body.agentId as string, userId) : null;
  if (testAgentId && typeof testAgentId === "object") return fail("managed_in_app", 409);

  // Counted BEFORE signing, atomically, against the tenant the token is for.
  let verdict: RateLimitResult;
  try {
    verdict = await deps.claim(userId);
  } catch (e) {
    await deps.logLimiterError(userId, e).catch(() => {});
    return fail("unavailable", 503);
  }
  if (!verdict.ok) return fail("rate_limited", 429, verdict.scope, verdict.retryAfterSec);

  const minted = await deps.mint({ userId, email: session.email, testAgentId });
  // The session's REAL limit (additive field). Fail-open: any failure omits it.
  let maxSeconds: number | undefined;
  try {
    maxSeconds = await deps.maxSeconds?.(userId, testAgentId);
  } catch {
    maxSeconds = undefined;
  }
  return NextResponse.json(Number.isInteger(maxSeconds) ? { ...minted, maxSeconds } : minted);
}

/** The reception draft test (see the top of this file). Nothing is stored. */
async function handleReceptionDraft(
  session: { userId: string; email: string | null },
  userId: string,
  profile: unknown,
  wantsAgent: boolean,
  deps: LiveTestDeps,
): Promise<NextResponse> {
  if (wantsAgent) return failDraft(400, { error: "invalid_voice_config", fields: ["profile: reception only"] });
  if (!deps.receptionDraftRow || !deps.mintReceptionDraft) return fail("not_configured", 500);
  const row = await deps.receptionDraftRow(userId);
  if (!row) return failDraft(409, { error: "not_testable" });
  // THE reception save's gate, in dry run: its 400 / 403 status and code, its fields as paths only.
  const planned = planReceptionDraft({
    profile,
    storedVoiceConfig: row.voiceConfig,
    storedColumns: row.columns,
    actor: receptionDraftActor(row.role),
  });
  if (!planned.ok) return failDraft(planned.status, planned.body);
  if (!deps.configured()) return fail("not_configured", 500);

  let verdict: RateLimitResult;
  try {
    verdict = await deps.claim(userId);
  } catch (e) {
    await deps.logLimiterError(userId, e).catch(() => {});
    return fail("unavailable", 503);
  }
  if (!verdict.ok) return fail("rate_limited", 429, verdict.scope, verdict.retryAfterSec);

  // The account's cap: the session config serves the stored voice profile's
  // (the draft never touches its duration), the same read as `maxSeconds`.
  const maxSeconds = liveTestMaxSeconds(row.columns.voiceProfile ?? null);
  const minted = await deps.mintReceptionDraft({
    userId,
    email: session.email,
    profile: planned.draft,
    ttlSec: maxSeconds + VOICE_TEST_JOIN_MARGIN_SEC,
  });
  return NextResponse.json({ ...minted, maxSeconds });
}
