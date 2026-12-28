// Production wiring of the signed-in tests' second step (lib/live-test/start.ts).
import { auth } from "@/auth";
import { sendAgent } from "@/lib/live-test/send-agent";
import type { TestStartDeps } from "@/lib/live-test/start";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { testPermitKey } from "@/lib/voice-try/start-permit";
import { voiceTryStarted } from "@/lib/voice-try/started";

const creds = () => {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
};

export const testStartDeps = (): TestStartDeps => ({
  session: async () => (await auth())?.user?.id ?? null,
  key: () => {
    const c = creds();
    return c && testPermitKey(c.apiSecret);
  },
  now: () => Date.now(),
  consume: (args) => consumeRateLimit(args),
  started: voiceTryStarted,
  send: async (roomName) => {
    const c = creds();
    if (!c) throw new Error("live-test signer not configured");
    return sendAgent(c, roomName);
  },
  logFailure: (userId, reason, error) =>
    logEvent({
      source: "web",
      level: "error",
      event: "live_test_start_failed",
      message: "Live test: the agent could not be sent",
      userId,
      metadata: { reason, errorClass: error instanceof Error ? error.name : "unknown" },
    }),
});
