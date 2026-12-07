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
import { parseVoice, type Voice } from "@/lib/voice/contract";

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
 * The voice a connector's calls are served when it has its own (stored
 * voice_config the contract reads): the call path's pipeline, the decision
 * throwing → today's (connectorVoiceForCall on the account's engine).
 * null = no own voice: its calls speak the account's voice.
 */
export async function connectorServedVoice(cfg: ChoiceAccountRow, voiceConfig: unknown): Promise<Voice | null> {
  const own = voiceConfig == null ? null : parseVoice(voiceConfig);
  if (!own || !own.ok) return null;
  return (await callVoiceForChoice(cfg, own.value)) ?? connectorVoiceForCall(own.value, effectiveRealtimeProvider(cfg.realtimeProvider));
}

/** One connector's choice. `connectorId` must be a LIVE row of this account (the caller checked it), or "legacy". */
export async function connectorVoiceChoice(userId: string, connectorId: string | null, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  if (!cfg) return null;
  if (!connectorId) return voiceChoiceFor(cfg, isAdmin);
  const row = await liveConnectorVoiceConfig(userId, connectorId);
  const served = await connectorServedVoice(cfg, row?.voiceConfig);
  if (!served) return voiceChoiceFor(cfg, isAdmin);
  return voiceChoiceOn(served, voiceEngineOf(served), cfg.primaryLanguage, isAdmin);
}
