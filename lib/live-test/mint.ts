// Signs the live-test room token — SERVER-ONLY. Moved verbatim from the route
// (same identity, room name, metadata, grants, TTL and agent dispatch); the
// credentials are passed in, so tests sign with dummy keys.
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from "livekit-server-sdk";

import type { LiveTestTokenResponse } from "@/lib/live-test/handler";
import { VOICE_TEST_SOURCE, VOICE_TEST_TOKEN_TTL_SEC } from "@/lib/live-test/policy";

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
