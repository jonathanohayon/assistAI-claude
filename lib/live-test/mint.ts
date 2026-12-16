// Signs the live-test room token — SERVER-ONLY. Moved verbatim from the route
// (same identity, room name, metadata, grants, TTL and agent dispatch); the
// credentials are passed in, so tests sign with dummy keys.
import { randomBytes } from "node:crypto";

import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";

import type { LiveTestTokenResponse } from "@/lib/live-test/handler";
import { RECEPTION_DRAFT_SCOPE, VOICE_TEST_SOURCE, VOICE_TEST_TOKEN_TTL_SEC } from "@/lib/live-test/policy";
import { TRY_ACCOUNT_ID, TRY_CONNECTOR_ID } from "@/lib/voice-try/ids";
import { VOICE_TRY_MAX_SECONDS, VOICE_TRY_TOKEN_TTL_SEC, type VoiceTryLocale } from "@/lib/voice-try/policy";

/**
 * Name of the agent registered by the worker (`config.ts:AGENT_NAME` in the
 * worker repo). Web rooms have no SIP dispatch rule, so the token forces the
 * dispatch through roomConfig.agents.
 */
export const WORKER_AGENT_NAME = "appointment-agent";

export async function mintLiveTestToken(
  creds: { url: string; apiKey: string; apiSecret: string },
  input: { userId: string; email: string | null; testAgentId: string | null },
): Promise<LiveTestTokenResponse> {
  const { userId, email, testAgentId } = input;
  // The worker reads participant.metadata to resolve the tenant (or the tested
  // outbound agent, routed to /api/agent/outbound-test-config).
  const sessionMeta = testAgentId
    ? JSON.stringify({ source: "outbound_test", agentId: testAgentId, userId })
    : JSON.stringify({ source: "web", userId });
  // One room per test session: no collision across tabs or devices.
  const roomName = `livetest-${userId}-${Date.now().toString(36)}`;
  const identity = `web-${userId}-${Math.random().toString(36).slice(2, 8)}`;

  const at = new AccessToken(creds.apiKey, creds.apiSecret, {
    identity,
    name: email ?? identity,
    metadata: sessionMeta,
    ttl: 15 * 60, // 15 minutes: plenty for a live test
  });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    // The worker reads the PARTICIPANT's metadata (it trusts `source`) and
    // accepts typed text from any participant that can publish data (agents
    // SDK textEnabled, topic "lk.chat"): neither is allowed. The browser
    // still RECEIVES the transcripts and the agent's audio: receiving needs no
    // publish grant, and components/live-test/connect-test-room.ts publishes
    // only the microphone (setMicrophoneEnabled, :84 and :123) and only
    // listens to data (RoomEvent.DataReceived, :99).
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  at.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: WORKER_AGENT_NAME, metadata: sessionMeta })],
  });

  const token = await at.toJwt();
  return { url: creds.url, token, roomName, identity };
}

/**
 * The vox microphone test's room token (POST /api/vox/mic-session). The
 * metadata is built HERE, on the server, from values the route validated:
 * the browser never supplies it and cannot change it (the token is signed
 * with the API secret). Shape (the worker matches it exactly):
 *   { source: "voice_test", userId, connectorId, profile }
 * `profile` = the tenant keys only (voiceId, style, language, engine, model:
 * tamara-voice TENANT_VOICE_KEYS), already accepted by applyTenantVoiceEdit
 * over the saved voice; the worker re-applies it over the same saved voice.
 * TTL = the 2-minute session plus a small join margin.
 */
export async function mintVoiceTestToken(
  creds: { url: string; apiKey: string; apiSecret: string },
  input: { userId: string; email: string | null; connectorId: string; profile: Record<string, unknown> },
): Promise<LiveTestTokenResponse> {
  const { userId, email, connectorId, profile } = input;
  const sessionMeta = JSON.stringify({ source: VOICE_TEST_SOURCE, userId, connectorId, profile });
  const roomName = `voicetest-${userId}-${Date.now().toString(36)}`;
  const identity = `web-${userId}-${Math.random().toString(36).slice(2, 8)}`;

  const at = new AccessToken(creds.apiKey, creds.apiSecret, {
    identity,
    name: email ?? identity,
    metadata: sessionMeta,
    ttl: VOICE_TEST_TOKEN_TTL_SEC,
  });
  // Audio in, audio out, nothing else: the mic client publishes no data (and
  // the worker would take published text as typed input), and the
  // participant can never rewrite the metadata the worker trusts. No
  // `attributes` in either token.
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  at.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: WORKER_AGENT_NAME, metadata: sessionMeta })],
  });
  return { url: creds.url, token: await at.toJwt(), roomName, identity };
}

/**
 * The receptionist's DRAFT voice test (POST /api/live-test/token with a
 * `profile`, lib/live-test/handler.ts): the mic test's contract, scoped to
 * the account's reception line. The metadata is built HERE from values the
 * handler validated (lib/live-test/reception-draft.ts planReceptionDraft, the
 * reception save's gate in dry run); the browser cannot change it (signed).
 * Shape (the worker matches it exactly; NO connectorId):
 *   { source: "voice_test", userId, scope: "reception", profile }
 * `profile` = the validated draft in the vox shape: { voiceId?, style?: { speed? } }.
 * TTL = the account's cap (`ttlSec`, computed by the handler) plus the join margin.
 */
export async function mintReceptionDraftToken(
  creds: { url: string; apiKey: string; apiSecret: string },
  input: { userId: string; email: string | null; profile: Record<string, unknown>; ttlSec: number },
): Promise<LiveTestTokenResponse> {
  const { userId, email, profile, ttlSec } = input;
  const sessionMeta = JSON.stringify({ source: VOICE_TEST_SOURCE, userId, scope: RECEPTION_DRAFT_SCOPE, profile });
  const roomName = `voicetest-${userId}-${Date.now().toString(36)}`;
  const identity = `web-${userId}-${Math.random().toString(36).slice(2, 8)}`;
  const at = new AccessToken(creds.apiKey, creds.apiSecret, { identity, name: email ?? identity, metadata: sessionMeta, ttl: ttlSec });
  // The mic test's grants: audio in, audio out, no data, no metadata update.
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  at.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: WORKER_AGENT_NAME, metadata: sessionMeta })],
  });
  return { url: creds.url, token: await at.toJwt(), roomName, identity };
}

/**
 * The vox home's real-voice try (issue #669, POST /api/public/voice-try): a
 * room token for THE try account's one connector (lib/voice-try/account.ts),
 * for a signed-out visitor. Everything in the metadata is a server constant
 * except the page language, which the route validated against
 * VOICE_TRY_LOCALES; the browser supplies nothing else. Shape (the worker's
 * voice_test session, worker src/origin.ts voiceTestOf):
 *   { source: "voice_test", userId: TRY_ACCOUNT_ID, connectorId: TRY_CONNECTOR_ID,
 *     profile: { language: { preferred: locale } }, maxSeconds: VOICE_TRY_MAX_SECONDS }
 * `profile` is what makes the call config route to the try connector (the
 * worker forwards it as `voiceTest` only when a profile object is present)
 * and speak the page's language (the shared tenant voice edit, as the mic
 * test). The worker hard-stops the session at maxSeconds.
 * Room "votry-<random>", identity random; TTL = the session + a join margin;
 * the mic test's grants (no data, no metadata update) and agent dispatch.
 */
export async function mintVoiceTryToken(
  creds: { url: string; apiKey: string; apiSecret: string },
  input: { locale: VoiceTryLocale },
): Promise<LiveTestTokenResponse> {
  const sessionMeta = JSON.stringify({
    source: VOICE_TEST_SOURCE,
    userId: TRY_ACCOUNT_ID,
    connectorId: TRY_CONNECTOR_ID,
    profile: { language: { preferred: input.locale } },
    maxSeconds: VOICE_TRY_MAX_SECONDS,
  });
  const rand = () => randomBytes(9).toString("base64url");
  const roomName = `votry-${rand()}`;
  const identity = `votry-${rand()}`;
  const at = new AccessToken(creds.apiKey, creds.apiSecret, {
    identity,
    name: identity,
    metadata: sessionMeta,
    ttl: VOICE_TRY_TOKEN_TTL_SEC,
  });
  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  at.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: WORKER_AGENT_NAME, metadata: sessionMeta })],
  });
  return { url: creds.url, token: await at.toJwt(), roomName, identity };
}
