// Production wiring of the vox real-voice try (lib/voice-try/handler.ts).
// SERVER-ONLY. Tests never import this file: they inject fakes.
import { AgentDispatchClient } from "livekit-server-sdk";

import { mintVoiceTryToken, WORKER_AGENT_NAME } from "@/lib/live-test/mint";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit, refundRateLimit } from "@/lib/rate-limit-db";
import { ensureTryAccount } from "@/lib/voice-try/account";
import type { VoiceTryDeps, VoiceTryEvent } from "@/lib/voice-try/handler";
import { VOICE_TRY_BUCKETS, VOICE_TRY_SEND_TIMEOUT_SEC } from "@/lib/voice-try/policy";
import type { VoiceTryStartDeps } from "@/lib/voice-try/start";
import { voiceTryStarted } from "@/lib/voice-try/started";

const creds = () => {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** In-process throttle: a flood of refusals never claims the dedup ledger each time. */
const THROTTLE_MS = 10 * 60 * 1000;
const lastAttempt = new Map<string, number>();

/** The event row: one literal name per case (the event class scan reads literals only). Ids only. */
function logVoiceTryEvent(e: VoiceTryEvent): Promise<void> {
  // No user id, no IP, hash, user agent or body: the metadata is the event's ids only.
  const metadata = { ...e.metadata };
  switch (e.event) {
    case "voice_try_off_requested":
      return logEvent({ source: "web", level: "warn", event: "voice_try_off_requested", message: "Voice try: requested while switched off", metadata });
    case "voice_try_cap_hit":
      return logEvent({ source: "web", level: "warn", event: "voice_try_cap_hit", message: "Voice try: a cap refused a try", metadata });
    case "voice_try_unavailable":
      return logEvent({ source: "web", level: "error", event: "voice_try_unavailable", message: "Voice try: unavailable (fail closed)", metadata });
    case "voice_try_account_drift":
      return logEvent({
        source: "web",
        level: "error",
        event: "voice_try_account_drift",
        message: e.metadata.tables.includes("try_rows_old_mode")
          ? "Voice try: the try account's rows are in the OLD shape (connector in voice mode); tries refused until a human updates or deletes them"
          : "Voice try: the try account differs from what the code expects; tries refused until fixed",
        metadata,
      });
  }
}

/** The once-a-day key: the event name, plus its scope / reason (ids only). */
function dedupKey(e: VoiceTryEvent): string {
  if (e.event === "voice_try_cap_hit") return `${e.event}:${e.metadata.scope}`;
  if (e.event === "voice_try_unavailable") return `${e.event}:${e.metadata.reason}`;
  return e.event;
}

/** Logs `e` at most once a day (shared ledger across instances). Never throws. */
export async function reportVoiceTryOnce(e: VoiceTryEvent, now = Date.now()): Promise<void> {
  const key = dedupKey(e);
  if (now - (lastAttempt.get(key) ?? -Infinity) < THROTTLE_MS) return;
  lastAttempt.set(key, now);
  try {
    const once = await consumeRateLimit({ bucket: VOICE_TRY_BUCKETS.eventDedup, accountId: key, windowMs: DAY_MS, perAccount: 1, global: 100 });
    if (!once.ok) return;
    await logVoiceTryEvent(e);
  } catch {
    // Best effort: the response never depends on it.
  }
}

export const voiceTryDeps = (): VoiceTryDeps => ({
  env: process.env,
  consume: (args) => consumeRateLimit(args),
  refund: (args) => refundRateLimit(args),
  ensureAccount: ensureTryAccount,
  configured: () => creds() !== null,
  mint: async (input) => {
    const c = creds();
    if (!c) throw new Error("voice-try signer not configured");
    return mintVoiceTryToken(c, input);
  },
  report: (e) => reportVoiceTryOnce(e),
});

/** The second step (lib/voice-try/start.ts). */
export const voiceTryStartDeps = (): VoiceTryStartDeps => ({
  env: process.env,
  now: () => Date.now(),
  consume: (args) => consumeRateLimit(args),
  started: voiceTryStarted,
  send: async (roomName) => {
    const c = creds();
    if (!c) throw new Error("voice-try signer not configured");
    const client = new AgentDispatchClient(c.url.replace(/^ws/, "http"), c.apiKey, c.apiSecret, { requestTimeout: VOICE_TRY_SEND_TIMEOUT_SEC });
    return client.createDispatch(roomName, WORKER_AGENT_NAME);
  },
  report: (e) => reportVoiceTryOnce(e),
});
