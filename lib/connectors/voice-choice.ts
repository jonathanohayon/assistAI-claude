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
import { inboundCallLanguage } from "@/lib/voice/inbound-call-voice";
import { readStoredVoice, storedVoiceRow } from "@/lib/voice/read";

import { connectorVoiceForCall } from "./voice-engine";

async function accountConfig(userId: string) {
  const [cfg] = await db.select().from(agentConfigs).where(eq(agentConfigs.userId, userId)).limit(1);
  return cfg ?? null;
}

/** The account's choice on the account's engine: what a NEW connector starts from (the wizard). */
export async function accountVoiceChoice(userId: string, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  return cfg ? voiceChoiceFor(cfg, isAdmin) : null;
}

/** One connector's choice. `connectorId` must be a LIVE row of this account (the caller checked it), or "legacy". */
export async function connectorVoiceChoice(userId: string, connectorId: string | null, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  if (!cfg) return null;
  if (!connectorId) return voiceChoiceFor(cfg, isAdmin);
  const [row] = await db
    .select({ voiceConfig: connectors.voiceConfig })
    .from(connectors)
    .where(and(eq(connectors.id, connectorId), eq(connectors.userId, userId), isNull(connectors.deletedAt)))
    .limit(1);
  const read = row?.voiceConfig == null ? null : readStoredVoice(row.voiceConfig, "connector_voice_choice", storedVoiceRow("connector", null, { id: connectorId, userId }));
  const own = read?.v1 ?? null;
  if (!own) return voiceChoiceFor(cfg, isAdmin);
  // The agent's stored language is the call's (the engine guard + the samples' language).
  const agentV2 = read?.v2 ?? null;
  const served = (await callVoiceForChoice(cfg, own, agentV2)) ?? connectorVoiceForCall(own, effectiveRealtimeProvider(cfg.realtimeProvider));
  return voiceChoiceOn(served, voiceEngineOf(served), inboundCallLanguage(cfg, agentV2), isAdmin);
}
