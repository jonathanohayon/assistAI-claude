// A connector's voice CHOICE (the receptionist's shape, lib/voice/choice.ts
// TenantVoiceChoice: our ids only, no engine, no engine voice name), on the
// engine its calls run on, with that engine's samples. SERVER-ONLY.
//   - a connector with its own voice: that voice as served at call time,
//     through the call path's own pipeline (lib/voice/choice-load.ts
//     callVoiceForChoice → lib/voice/inbound-call-voice.ts: the account's
//     engine unless an admin pinned one, the engine override, the ENGINE ×
//     LANGUAGE fallback, the read-time mapping), so `current`, the options
//     and the samples are those of the engine callers hear; the decision
//     throwing → today's (connectorVoiceForCall on the account's engine);
//   - a connector without one (voice_config NULL), the "legacy" card, and
//     the wizard before a connector exists: the account's own choice
//     (voiceChoiceFor, exactly the receptionist's).
// null = the account has no agent config.

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, connectors } from "@/lib/db/schema";
import { effectiveRealtimeProvider } from "@/lib/realtime-provider";
import type { TenantVoiceChoice } from "@/lib/voice/choice";
import { voiceEngineOf } from "@/lib/voice/choice";
import { callVoiceForChoice, voiceChoiceFor, voiceChoiceOn } from "@/lib/voice/choice-load";
import type { ChoiceAccountRow } from "@/lib/voice/choice-load";
import type { Voice } from "@/lib/voice/contract";
import { inboundCallLanguage } from "@/lib/voice/inbound-call-voice";
import { readStoredVoice, storedVoiceRow, type VoiceV2 } from "@/lib/voice/read";

import { connectorVoiceForCall } from "./voice-engine";

/** The account's agent config row, null = none. */
export async function accountConfig(userId: string) {
  const [cfg] = await db.select().from(agentConfigs).where(eq(agentConfigs.userId, userId)).limit(1);
  return cfg ?? null;
}

/** The account's choice on the account's engine: what a NEW connector starts from (the wizard). */
export async function accountVoiceChoice(userId: string, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  return cfg ? voiceChoiceFor(cfg, isAdmin) : null;
}

/** A LIVE connector row of this account (its stored voice_config only); null = no such live row. */
export async function liveConnectorVoiceConfig(userId: string, connectorId: string): Promise<{ voiceConfig: unknown } | null> {
  const [row] = await db
    .select({ voiceConfig: connectors.voiceConfig })
    .from(connectors)
    .where(and(eq(connectors.id, connectorId), eq(connectors.userId, userId), isNull(connectors.deletedAt)))
    .limit(1);
  return row ?? null;
}

/**
 * A stored connectors.voice_config through the stored-voice reader (v1 or
 * v2; the fallback event names the row). null = no own voice (NULL or
 * unreadable): its calls speak the account's voice.
 */
export function connectorOwnVoice(voiceConfig: unknown, ids: { id: string; userId: string }): { v1: Voice; v2: VoiceV2 | null } | null {
  if (voiceConfig == null) return null;
  const read = readStoredVoice(voiceConfig, "connector_voice_choice", storedVoiceRow("connector", null, ids));
  return read.v1 ? { v1: read.v1, v2: read.v2 } : null;
}

/**
 * The voice a connector's calls are served when it has its own (stored
 * voice_config the reader reads): the call path's pipeline, the decision
 * throwing → today's (connectorVoiceForCall on the account's engine).
 * null = no own voice: its calls speak the account's voice.
 */
export async function connectorServedVoice(
  cfg: ChoiceAccountRow,
  voiceConfig: unknown,
  ids: { id: string; userId: string } = { id: "", userId: cfg.userId },
): Promise<Voice | null> {
  const read = connectorOwnVoice(voiceConfig, ids);
  if (!read) return null;
  const own = read.v1;
  // The agent's stored v2 voice: its language is the call's (the engine guard).
  const agentV2 = read.v2;
  return (await callVoiceForChoice(cfg, own, agentV2)) ?? connectorVoiceForCall(own, effectiveRealtimeProvider(cfg.realtimeProvider));
}

/** One connector's choice. `connectorId` must be a LIVE row of this account (the caller checked it), or "legacy". */
export async function connectorVoiceChoice(userId: string, connectorId: string | null, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  if (!cfg) return null;
  if (!connectorId) return voiceChoiceFor(cfg, isAdmin);
  const row = await liveConnectorVoiceConfig(userId, connectorId);
  const ids = { id: connectorId, userId };
  const served = await connectorServedVoice(cfg, row?.voiceConfig, ids);
  if (!served) return voiceChoiceFor(cfg, isAdmin);
  // The agent's stored language is the call's (the engine guard + the samples' language).
  const agentV2 = connectorOwnVoice(row?.voiceConfig, ids)?.v2 ?? null;
  return voiceChoiceOn(served, voiceEngineOf(served), inboundCallLanguage(cfg, agentV2), isAdmin);
}
