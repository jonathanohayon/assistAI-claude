// Production wiring of the vox microphone test (POST /api/vox/mic-session).
// Tests reuse the handler and replace every I/O (no DB, dummy signer keys).
import { and, eq, isNull } from "drizzle-orm";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { agentConfigs, connectors, users } from "@/lib/db/schema";
import { mintVoiceTestToken } from "@/lib/live-test/mint";
import type { VoiceTestDeps } from "@/lib/live-test/voice-test";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";
import { currentInboundVoice } from "@/lib/voice/store";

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
    accountVoice: async (userId) => {
      const [cfg] = await db
        .select({
          voiceConfig: agentConfigs.voiceConfig,
          voice: agentConfigs.voice,
          model: agentConfigs.model,
          speed: agentConfigs.speed,
          realtimeProvider: agentConfigs.realtimeProvider,
          voiceProfile: agentConfigs.voiceProfile,
          noiseReductionLevel: agentConfigs.noiseReductionLevel,
        })
        .from(agentConfigs)
        .where(eq(agentConfigs.userId, userId))
        .limit(1);
      return cfg ? currentInboundVoice(cfg.voiceConfig, cfg) : null;
    },
    accountEngine: async (userId) => {
      const [cfg] = await db
        .select({ realtimeProvider: agentConfigs.realtimeProvider })
        .from(agentConfigs)
        .where(eq(agentConfigs.userId, userId))
        .limit(1);
      return effectiveRealtimeProvider(cfg?.realtimeProvider);
    },
    configured: () => creds() !== null,
    consume: (args) => consumeRateLimit(args),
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
    // The VP's rule: a global cap hit is an EVENT, never an alert e-mail.
    logGlobalCap: (userId, bucket) =>
      logEvent({
        source: "web",
        level: "warn",
        event: "voice_test_global_cap",
        message: "Microphone test: a global cap refused a session",
        userId,
        metadata: { bucket },
      }),
  };
}
