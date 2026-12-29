// The room token of the call-center demo's voice try. SERVER-ONLY. The
// credentials are passed in, so tests sign with dummy keys.
import { randomBytes } from "node:crypto";

import { AccessToken, TrackSource } from "livekit-server-sdk";

import { CC_TRY_ROOM_PREFIX, CC_TRY_TOKEN_TTL_SEC, ccTryAgentId, type CcTryLocale } from "@/lib/cc-voice-try/policy";

/**
 * Room and identity "cctry-<random>". The token only joins this room: it hears,
 * and publishes a microphone only; no data, no metadata update. The agent is sent by the second step
 * (start.ts). The metadata is an outbound test's, without an account.
 */
export async function mintCcTryToken(
  creds: { url: string; apiKey: string; apiSecret: string },
  input: { locale: CcTryLocale; voice: string },
): Promise<{ url: string; token: string; room: string }> {
  const name = () => `${CC_TRY_ROOM_PREFIX}${randomBytes(9).toString("base64url")}`;
  const room = name();
  const identity = name();
  const at = new AccessToken(creds.apiKey, creds.apiSecret, {
    identity,
    name: identity,
    metadata: JSON.stringify({ source: "outbound_test", agentId: ccTryAgentId(input.locale, input.voice), userId: "" }),
    ttl: CC_TRY_TOKEN_TTL_SEC,
  });
  at.addGrant({ roomJoin: true, room, canPublish: true, canPublishSources: [TrackSource.MICROPHONE], canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false });
  return { url: creds.url, token: await at.toJwt(), room };
}
