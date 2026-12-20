// The account's LIVE connectors whose engine an admin pinned (voice.engine ≠
// "auto"), for the ENGINE × LANGUAGE save check (lib/engine-language-save.ts:
// a primaryLanguage change one of them can't speak is refused). Also: does
// the account have a live connector with its OWN voice (the admin view's
// line under the account voice, accountHasOwnVoiceAgents). SERVER-ONLY.
// Reads a connector's id and voice_config only.

import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectors } from "@/lib/db/schema";
import type { RealtimeProvider } from "@/lib/realtime-provider";
import { voiceSettingsEngine } from "@/lib/voice/contract";
import { readStoredVoice, storedVoiceRow } from "@/lib/voice/read";

/** A live connector whose engine an admin pinned; `model` = its voice's own model (null = the account's). */
export type PinnedConnectorEngine = { id: string; engine: RealtimeProvider; model: string | null };

export async function loadPinnedConnectorEngines(userId: string): Promise<PinnedConnectorEngine[]> {
  const rows = await db
    .select({ id: connectors.id, voiceConfig: connectors.voiceConfig })
    .from(connectors)
    .where(and(eq(connectors.userId, userId), isNull(connectors.deletedAt)));
  const out: PinnedConnectorEngine[] = [];
  for (const r of rows) {
    if (r.voiceConfig == null) continue;
    const v = readStoredVoice(r.voiceConfig, "connector_pinned_engines", storedVoiceRow("connector", r, { userId })).v1;
    if (!v || v.engine === "auto") continue;
    out.push({ id: r.id, engine: voiceSettingsEngine(v.engine), model: v.advanced.model });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The ONE query behind accountHasOwnVoiceAgents: at most one row, this
 * account's live connectors (not soft-deleted) with their own voice_config.
 */
export function ownVoiceAgentsSelect(userId: string) {
  return db
    .select({ id: connectors.id })
    .from(connectors)
    .where(and(eq(connectors.userId, userId), isNull(connectors.deletedAt), isNotNull(connectors.voiceConfig)))
    .limit(1);
}

export type OwnVoiceAgentsQuery = (userId: string) => Promise<readonly unknown[]>;

const ownVoiceAgentsDbQuery: OwnVoiceAgentsQuery = (userId) => ownVoiceAgentsSelect(userId);

/**
 * True when the account has a live agent with its own voice: such an agent
 * does not follow a change of the account's voice, so the ADMIN tenant view
 * says so under the voice control (components/bricks/voice/OwnVoiceAgentsNote).
 * Computed on the server and passed as a prop. Tests inject `query`.
 */
export async function accountHasOwnVoiceAgents(userId: string, query: OwnVoiceAgentsQuery = ownVoiceAgentsDbQuery): Promise<boolean> {
  return (await query(userId)).length > 0;
}
