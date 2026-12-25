// One connector with its saved address (B7): the reader behind
// GET /api/dashboard/connectors/[id]. SERVER-ONLY, read only.
//   - the card is the LIST's card (loadConnectorsPage: same state, lastCallAt,
//     deletable, numberLabel rule), so the two can never disagree;
//   - plus `url` (the customer's own saved address, in full: they typed it)
//     and `voiceConfig` as stored (connectors.voice_config; null = the
//     account's voice);
//   - "legacy" = the derived card (when the account shows one) + the
//     account-level tools_config.clientAgent.url and agent_configs.voice_config
//     as stored;
//   - NEVER the secret (secretSet only): neither query selects it;
//   - `secretNeverShown`: made on the demo and not regenerated since
//     (./secret-shown.ts); always false for "legacy";
//   - a soft-deleted row, another account's id, a non-uuid → null (404).

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, connectors } from "@/lib/db/schema";
import { parseTools } from "@/lib/tools/store";

import { LEGACY_CONNECTOR_ID } from "./legacy";
import { loadConnectorsPage, type ConnectorsPageOptions } from "./page";
import { secretNeverShown } from "./secret-shown";
import type { ConnectorDetail, ConnectorVoiceConfig } from "./types";
import { isConnectorUuid } from "./validate";

const asVoice = (v: unknown): ConnectorVoiceConfig | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as ConnectorVoiceConfig) : null);

export async function loadConnectorDetail(userId: string, id: string, opts: ConnectorsPageOptions = {}): Promise<ConnectorDetail | null> {
  if (id !== LEGACY_CONNECTOR_ID && !isConnectorUuid(id)) return null;
  const page = await loadConnectorsPage(userId, opts);
  const card = page?.connectors.find((c) => c.id === id);
  if (!card) return null;
  if (id === LEGACY_CONNECTOR_ID) {
    const [cfg] = await db
      .select({ toolsConfig: agentConfigs.toolsConfig, voiceConfig: agentConfigs.voiceConfig })
      .from(agentConfigs)
      .where(eq(agentConfigs.userId, userId))
      .limit(1);
    const parsed = parseTools(cfg?.toolsConfig ?? null);
    // The card exists only when the setting parses with a url: same read.
    if (!parsed.ok) return null;
    return { ...card, url: parsed.value.clientAgent.url, voiceConfig: asVoice(cfg?.voiceConfig), secretNeverShown: false };
  }
  const [row] = await db
    .select({ url: connectors.url, voiceConfig: connectors.voiceConfig })
    .from(connectors)
    .where(and(eq(connectors.id, id), eq(connectors.userId, userId), isNull(connectors.deletedAt)))
    .limit(1);
  if (!row) return null;
  return { ...card, url: row.url, voiceConfig: asVoice(row.voiceConfig), secretNeverShown: card.secretSet && (await secretNeverShown(userId, id)) };
}
