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
//     (accountVoiceChoiceWithoutRate: the receptionist's, without its « Écouter » rate).
// null = the account has no agent config.

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, connectors } from "@/lib/db/schema";
import { effectiveRealtimeProvider, type RealtimeProvider } from "@/lib/realtime-provider";
import type { TenantVoiceChoice } from "@/lib/voice/choice";
import { voiceEngineOf } from "@/lib/voice/choice";
import { accountVoiceChoiceWithoutRate, callVoiceForChoice, voiceChoiceOn } from "@/lib/voice/choice-load";
import type { ChoiceAccountRow } from "@/lib/voice/choice-load";
import type { Voice } from "@/lib/voice/contract";
import { inboundCallLanguage } from "@/lib/voice/inbound-call-voice";
import { readStoredVoice, storedVoiceRow, type VoiceV2 } from "@/lib/voice/read";
import { voiceDisplayRank } from "@/lib/voice/voice-label";

import { connectorVoiceForCall } from "./voice-engine";

/** The account's agent config row, null = none. */
export async function accountConfig(userId: string) {
  const [cfg] = await db.select().from(agentConfigs).where(eq(agentConfigs.userId, userId)).limit(1);
  return cfg ?? null;
}

/**
 * A connector's (an agent's) voice options in the pickers' DISPLAY order
 * (lib/voice/voice-label.ts voiceDisplayRank: VOICE_DISPLAY_ORDER for the first
 * block, the other engines by id): THE order every agent list is served in, so
 * the picker, the view's byLanguage lists and this choice agree (issue #666:
 * the browser has no id to sort by). The receptionist's own picker keeps its
 * served order (lib/voice/choice-load.ts voiceChoiceFor, not this).
 */
export function inDisplayOrder<T extends { options: readonly { id: string }[] }>(choice: T): T {
  return { ...choice, options: [...choice.options].sort((a, b) => voiceDisplayRank(a.id) - voiceDisplayRank(b.id)) };
}

/** The account's choice on the account's engine: what a NEW connector starts from (the wizard). */
export async function accountVoiceChoice(userId: string, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  return cfg ? inDisplayOrder(await accountVoiceChoiceWithoutRate(cfg, isAdmin)) : null;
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
 * voice_config the v1/v2 reader reads): the call path's pipeline, the
 * decision throwing → today's (connectorVoiceForCall on the account's
 * engine). null = no own voice: its calls speak the account's voice.
 */
export async function connectorServedVoice(cfg: ChoiceAccountRow, connectorId: string, voiceConfig: unknown): Promise<Voice | null> {
  const read = connectorOwnVoice(voiceConfig, { id: connectorId, userId: cfg.userId });
  if (!read) return null;
  // The agent's stored v2 voice: its language is the call's (the engine guard).
  return servedOwnVoice(cfg, read.v1, read.v2);
}

/** A connector's own voice as its calls are served (`agentV2` = the same voice read as v2, its language the call's). */
async function servedOwnVoice(cfg: ChoiceAccountRow, own: Voice, agentV2: VoiceV2 | null): Promise<Voice> {
  return (await callVoiceForChoice(cfg, own, agentV2)) ?? connectorVoiceForCall(own, effectiveRealtimeProvider(cfg.realtimeProvider));
}

/**
 * The engine a connector's calls run on with `voice` as its own voice (a
 * voice ABOUT TO BE STORED by the connector PATCH / create, lib/connectors/write.ts):
 * connectorServedVoice's resolution (the one the « Voix et style » save and
 * the picker read), applied to that voice. `storedV2` = the row's stored
 * voice read as v2 (its preferred language stays the call's: a v1 write
 * never changes it); null on a create. `cfg` null (no agent config) → the
 * read-time mapping on `accountEngine` (what such a call is served).
 */
export async function connectorCallEngine(
  cfg: ChoiceAccountRow | null,
  voice: Voice,
  storedV2: VoiceV2 | null,
  accountEngine: RealtimeProvider,
): Promise<RealtimeProvider> {
  return voiceEngineOf(await connectorCallVoice(cfg, voice, storedV2, accountEngine));
}

/**
 * The VOICE a connector's calls are served with `voice` as its own voice
 * (connectorCallEngine's resolution, the voice itself): the « Voix et style »
 * view runs it once per call language (lib/voice/connector-voice-view.ts
 * byLanguage), the call's own pipeline with that language.
 */
export async function connectorCallVoice(
  cfg: ChoiceAccountRow | null,
  voice: Voice,
  storedV2: VoiceV2 | null,
  accountEngine: RealtimeProvider,
): Promise<Voice> {
  return cfg ? await servedOwnVoice(cfg, voice, storedV2) : connectorVoiceForCall(voice, accountEngine);
}

/** One connector's choice. `connectorId` must be a LIVE row of this account (the caller checked it), or "legacy". */
export async function connectorVoiceChoice(userId: string, connectorId: string | null, isAdmin: boolean): Promise<TenantVoiceChoice | null> {
  const cfg = await accountConfig(userId);
  if (!cfg) return null;
  if (!connectorId) return inDisplayOrder(await accountVoiceChoiceWithoutRate(cfg, isAdmin));
  const row = await liveConnectorVoiceConfig(userId, connectorId);
  const served = await connectorServedVoice(cfg, connectorId, row?.voiceConfig);
  if (!served) return inDisplayOrder(await accountVoiceChoiceWithoutRate(cfg, isAdmin));
  // The agent's stored language is the call's (the engine guard + the samples' language).
  const agentV2 = connectorOwnVoice(row?.voiceConfig, { id: connectorId, userId })?.v2 ?? null;
  return inDisplayOrder(await voiceChoiceOn(served, voiceEngineOf(served), inboundCallLanguage(cfg, agentV2), isAdmin));
}
