// The account's LIVE connectors whose engine an admin pinned (voice.engine ≠
// "auto"), for the ENGINE × LANGUAGE save check (lib/engine-language-save.ts:
// a primaryLanguage change one of them can't speak is refused). SERVER-ONLY.
// Reads a connector's id and voice_config only.

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectors } from "@/lib/db/schema";
import type { RealtimeProvider } from "@/lib/realtime-provider";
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
    out.push({ id: r.id, engine: v.engine, model: v.advanced.model });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
