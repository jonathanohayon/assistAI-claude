// Production wiring of the live-test token handler (the route). Tests reuse
// it and replace only the session and the signer.
import { isUuid } from "@/lib/uuid";
import { isCallCentresAppAgent } from "@/lib/mission/store";
import { and, eq } from "drizzle-orm";

import { auth } from "@/auth";
import { resolveScopeUserId } from "@/lib/admin-impersonate";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { db } from "@/lib/db";
import { agentConfigs, outboundAgents, users } from "@/lib/db/schema";
import type { LiveTestDeps } from "@/lib/live-test/handler";
import { outboundTestRefusal, testAccountRefusal } from "@/lib/live-test/account-gate";
import { liveTestMaxSeconds } from "@/lib/live-test/max-seconds";
import { mintLiveTestToken, mintReceptionDraftToken } from "@/lib/live-test/mint";
import {
  LIVE_TEST_BUCKET,
  LIVE_TEST_GLOBAL_LIMIT,
  LIVE_TEST_PER_ACCOUNT_LIMIT,
  LIVE_TEST_WINDOW_MS,
} from "@/lib/live-test/policy";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";

const creds = () => {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
};

export const liveTestDeps: LiveTestDeps = {
  session: async () => {
    const s = await auth();
    return s?.user?.id ? { userId: s.user.id, email: s.user.email ?? null } : null;
  },
  configured: () => creds() !== null,
  resolveScope: (sessionUserId, asUserId) => resolveScopeUserId({ sessionUserId, asUserId }),
  outboundGate: outboundCampaignsGate,
  accountRefusal: (userId, agentId) => (agentId === null ? testAccountRefusal(userId) : outboundTestRefusal(userId, agentId)),
  // accountId = the scoped tenant (the ?asUserId target for admins).
  claim: (userId) =>
    consumeRateLimit({
      bucket: LIVE_TEST_BUCKET,
      accountId: userId,
      windowMs: LIVE_TEST_WINDOW_MS,
      perAccount: LIVE_TEST_PER_ACCOUNT_LIMIT,
      global: LIVE_TEST_GLOBAL_LIMIT,
    }),
  findOutboundAgent: async (agentId, userId) => {
    if (!isUuid(agentId)) return null;
    const [a] = await db
      .select({ id: outboundAgents.id, mission: outboundAgents.mission })
      .from(outboundAgents)
      .where(and(eq(outboundAgents.id, agentId), eq(outboundAgents.userId, userId)))
      .limit(1);
    if (a && isCallCentresAppAgent(a.mission)) return { managedInApp: true };
    return a?.id ?? null;
  },
  mint: async (input) => {
    const c = creds();
    if (!c) throw new Error("live-test signer not configured");
    return mintLiveTestToken(c, input);
  },
  // Reception: the account's stored voice profile (one read); an outbound-agent
  // test serves no profile, so the default cap (lib/live-test/max-seconds.ts).
  maxSeconds: async (userId, testAgentId) => {
    if (testAgentId) return liveTestMaxSeconds(null);
    const [row] = await db
      .select({ voiceProfile: agentConfigs.voiceProfile })
      .from(agentConfigs)
      .where(eq(agentConfigs.userId, userId))
      .limit(1);
    return liveTestMaxSeconds(row?.voiceProfile ?? null);
  },
  // The reception draft test: the account's stored voice + columns + role, one read (never written).
  receptionDraftRow: async (userId) => {
    const [row] = await db
      .select({
        voice: agentConfigs.voice,
        model: agentConfigs.model,
        speed: agentConfigs.speed,
        realtimeProvider: agentConfigs.realtimeProvider,
        voiceProfile: agentConfigs.voiceProfile,
        noiseReductionLevel: agentConfigs.noiseReductionLevel,
        voiceConfig: agentConfigs.voiceConfig,
        role: users.role,
      })
      .from(agentConfigs)
      .innerJoin(users, eq(users.id, agentConfigs.userId))
      .where(eq(agentConfigs.userId, userId))
      .limit(1);
    if (!row) return null;
    const { voiceConfig, role, ...columns } = row;
    return { voiceConfig, columns, role: role ?? null };
  },
  mintReceptionDraft: async (input) => {
    const c = creds();
    if (!c) throw new Error("live-test signer not configured");
    return mintReceptionDraftToken(c, input);
  },
  logLimiterError: (userId, e) =>
    logEvent({
      source: "web",
      level: "error",
      event: "live_test_rate_limit_failed",
      message: "Live test: rate limiter unavailable",
      userId,
      metadata: { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" },
    }),
};
