// The worker's events of a demo voice try, which has no account: reduced to
// ONE admin-only name with ids and numbers. SERVER-ONLY.
import { isCcTryAgentId } from "@/lib/cc-voice-try/policy";
import { ccTryStartedCall } from "@/lib/cc-voice-try/started";
import { logEvent, type LogLevel } from "@/lib/logger";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";

/** The usage event's name (lib/finance/cost.ts OPENAI_USAGE_EVENT). */
const USAGE = "openai_usage";
const NUMBERS = ["inputTokens", "outputTokens", "cachedTokens", "durationSeconds", "costUsd"] as const;
const LEVELS: readonly string[] = ["info", "warn", "error"] satisfies LogLevel[];

export const CC_TRY_EVENT_MESSAGE = "Demo voice try: session event";

/** Whether a posted event is a demo voice try's: its agent id, and no account. */
export function isCcTryEvent(body: { userId?: string | null; metadata?: Record<string, unknown> }): boolean {
  const origin = body.metadata?.origin as { agentId?: unknown; userId?: unknown } | null | undefined;
  return !body.userId && isCcTryAgentId(origin?.agentId) && !origin?.userId;
}

/**
 * The same for a session that could not tell its origin: no account, no number,
 * and the call id of a room we started.
 */
export async function isCcTryUnknownEvent(
  body: { userId?: string | null; metadata?: Record<string, unknown> },
  startedCall: (callId: string) => Promise<boolean> = ccTryStartedCall,
): Promise<boolean> {
  const { origin, callId, toNumber } = body.metadata ?? {};
  if (body.userId || toNumber || typeof callId !== "string" || (origin as { kind?: unknown } | null | undefined)?.kind !== "unknown") return false;
  return startedCall(callId).catch(() => false);
}

/** What is kept: the original name, the call id and, for the usage event, its engine and numbers. */
export function ccTryEventMetadata(name: string, metadata: Record<string, unknown> = {}): Record<string, string | number> {
  const out: Record<string, string | number> = { originalEvent: /^[a-z0-9_]{1,64}$/.test(name) ? name : "other" };
  const { callId } = metadata;
  if (typeof callId === "string" && /^[0-9a-f]{16}$/.test(callId)) out.callId = callId;
  if (name === USAGE) {
    out.provider = effectiveRealtimeProvider(typeof metadata.provider === "string" ? metadata.provider : undefined);
    for (const k of NUMBERS) {
      const v = metadata[k];
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) out[k] = v;
    }
  }
  return out;
}

export async function logCcTryEvent(originalEvent: string, posted: { level?: string; metadata?: Record<string, unknown> }): Promise<void> {
  await logEvent({
    source: "agent",
    event: "cc_voice_try_event",
    message: CC_TRY_EVENT_MESSAGE,
    level: LEVELS.includes(posted.level ?? "") ? (posted.level as LogLevel) : "info",
    metadata: ccTryEventMetadata(originalEvent, posted.metadata),
  });
}

/**
 * A usage without an account or a number, while the started rooms could not be
 * read: nobody can say whose it is. Stored under its own admin-only name, in no
 * finance figure.
 */
export async function logCcTryUnsortedUsage(usage: Record<string, unknown>): Promise<void> {
  await logEvent({
    source: "agent",
    event: "cc_voice_try_usage_unsorted",
    message: "Usage without an account, not counted in finance: the demo voice try's rooms could not be read",
    level: "error",
    metadata: ccTryEventMetadata(USAGE, usage),
  });
}
