// Production wiring of the vox microphone test (POST /api/vox/mic-session).
// Tests reuse the handler and replace every I/O (no DB, dummy signer keys).
import { and, eq, isNull } from "drizzle-orm";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { connectors, users } from "@/lib/db/schema";
import { testAccountRefusal } from "@/lib/live-test/account-gate";
import { mintVoiceTestToken } from "@/lib/live-test/mint";
import { testEditDbDeps } from "@/lib/live-test/voice-test-edit-deps";
import type { VoiceTestDeps } from "@/lib/live-test/voice-test";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit, refundRateLimit } from "@/lib/rate-limit-db";
import { testEngineNames } from "@/lib/voice/test-engine-names";

const creds = () => {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
};

export function voiceTestDeps(): VoiceTestDeps {
  return {
    env: process.env,
    session: async () => {
      const s = await auth();
      return s?.user?.id ? { userId: s.user.id, email: s.user.email ?? null } : null;
    },
    accountSite: async (userId) => {
      const [u] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
      return u?.site ?? null;
    },
    findConnector: async (connectorId, userId) => {
      const [c] = await db
        .select({ id: connectors.id, mode: connectors.mode, enabled: connectors.enabled, voiceConfig: connectors.voiceConfig })
        .from(connectors)
        .where(and(eq(connectors.id, connectorId), eq(connectors.userId, userId), isNull(connectors.deletedAt)))
        .limit(1);
      return c ?? null;
    },
    accountRefusal: (userId) => testAccountRefusal(userId, "inbound"),
    edit: testEditDbDeps,
    configured: () => creds() !== null,
    engineNames: () => testEngineNames(),
    consume: (args) => consumeRateLimit({ ...args, withAt: true }),
    refund: (args) => refundRateLimit(args),
    mint: async (input) => {
      const c = creds();
      if (!c) throw new Error("voice-test signer not configured");
      return mintVoiceTestToken(c, input);
    },
    logLimiterError: (userId, e) =>
      logEvent({
        source: "web",
        level: "error",
        event: "voice_test_rate_limit_failed",
        message: "Microphone test: rate limiter unavailable",
        userId,
        metadata: { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" },
      }),
    logLimitReached: (userId, limit) =>
      logEvent({
        source: "web",
        level: "info",
        event: "voice_test_limit_reached",
        message: "Microphone test: a limit of the account refused a session",
        userId,
        metadata: { limit },
      }),
    // The VP's rule: a global cap hit is an EVENT, never an alert e-mail.
    logGlobalCap: (userId, bucket) =>
      logEvent({
        source: "web",
        level: "warn",
        event: "voice_test_global_cap",
        message: "Microphone test: a global cap refused a session",
        userId,
        metadata: { bucket, limit: "global" },
      }),
  };
}
