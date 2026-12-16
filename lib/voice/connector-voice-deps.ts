// Production wiring of the « Voix et style » GET + SAVE
// (lib/voice/connector-voice-save.ts), the database part only: the session
// is read by the route (auth), so tests reuse these with their own session.

import { eq, sql } from "drizzle-orm";

import { liveConnectorVoiceConfig } from "@/lib/connectors/voice-choice";
import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import type { Reader } from "@/lib/connectors/write";
import type { ConnectorVoiceDeps } from "@/lib/voice/connector-voice-save";
import { connectorVoiceViewDeps, loadConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { isStoredV2, readStoredVoice, storedVoiceRow } from "@/lib/voice/read";
import { getStyleOpened } from "@/lib/voice/style-opened";
import { currentInboundVoice } from "@/lib/voice/store";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

/**
 * The save's compare-and-set (ConnectorVoiceDeps.write) on `on`: the pool,
 * or a transaction (the one-request save, app/api/vox/connectors/[id]/save,
 * writes it inside the connector's transaction). The SAME statement either
 * way: stores `next` iff the row is a non-deleted connector of `userId`
 * whose voice_config equals `expected`; false = nothing written.
 */
export async function connectorVoiceWriteIn(on: Reader, userId: string, connectorId: string, expected: unknown, next: unknown): Promise<boolean> {
  const exp = expected == null ? null : JSON.stringify(expected);
  const r = (await on.execute(sql`
    UPDATE connectors SET voice_config = ${JSON.stringify(next)}::jsonb, updated_at = now()
     WHERE id = ${connectorId} AND user_id = ${userId} AND deleted_at IS NULL
       AND voice_config IS NOT DISTINCT FROM ${exp}::jsonb
    RETURNING id
  `)) as Rows;
  return rowsOf(r).length === 1;
}

export const connectorVoiceDbDeps: ConnectorVoiceDeps = {
  // Switched-off rows included (a save on an off agent is allowed); deleted ones never.
  connector: (userId, connectorId) => liveConnectorVoiceConfig(userId, connectorId),
  view: (userId, connectorId, viewer, opened) => loadConnectorVoiceView(userId, connectorId, viewer, { ...connectorVoiceViewDeps, opened: () => opened }),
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
    if (!cfg) return null;
    // A stored v2 account voice as stored (its style / language kept); else the v1 view (columns included).
    const read = cfg.voiceConfig == null ? null : readStoredVoice(cfg.voiceConfig, "connector_voice_save_account", storedVoiceRow("agent_config", null, { userId }));
    return read && isStoredV2(read) ? cfg.voiceConfig : currentInboundVoice(cfg.voiceConfig, cfg);
  },
  opened: () => getStyleOpened(),
  consume: (args) => consumeRateLimit(args),
  write: (userId, connectorId, expected, next) => connectorVoiceWriteIn(db, userId, connectorId, expected, next),
  logError: (userId, e) =>
    logEvent({
      source: "web",
      level: "error",
      event: "connector_voice_save_failed",
      message: "Voice save: the database or the limiter failed",
      ...(userId ? { userId } : {}),
      metadata: { error: e instanceof Error ? e.constructor?.name || "Error" : typeof e },
    }),
};

/** users.site of the account (the vox route opens for a vox account only). */
export async function voiceAccountSite(userId: string): Promise<string | null> {
  const [u] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.site ?? null;
}
