// SERVER-ONLY. When an admin switches the ACCOUNT's engine, every live
// connector whose voice follows the account (its own voice_config, engine
// "auto") moves to its equivalent on the new engine — the same rule as the
// receptionist's voice (lib/voice/choice.ts voiceAfterEngineSwitch). Run in
// the transaction that writes the engine switch.
//   - voice_config NULL (the connector uses the account's voice): left NULL;
//   - a connector pinned to its own engine by an admin: left as it is;
//   - a soft-deleted connector: never touched;
//   - a connector whose stored voice is v2: left as it is (this rewrite is a
//     v1 write and would drop its v2 keys; its calls still follow the
//     account's engine through the read-time mapping, connectorVoiceForCall).

import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, connectors } from "@/lib/db/schema";
import { effectiveRealtimeProvider, type RealtimeProvider } from "@/lib/realtime-provider";
import { voiceAfterEngineSwitch } from "@/lib/voice/choice";
import { isStoredV2, readStoredVoice, storedVoiceRow } from "@/lib/voice/read";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Tx | typeof db;

/** The account's engine (agent_configs.realtime_provider; none = OpenAI). */
export async function accountEngine(r: Reader, userId: string): Promise<RealtimeProvider> {
  const [cfg] = await r
    .select({ realtimeProvider: agentConfigs.realtimeProvider })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, userId))
    .limit(1);
  return effectiveRealtimeProvider(cfg?.realtimeProvider);
}

/** Returns the number of connector rows rewritten. */
export async function connectorVoicesAfterEngineSwitch(tx: Reader, userId: string, from: RealtimeProvider, to: RealtimeProvider): Promise<number> {
  if (from === to) return 0;
  const rows = await tx
    .select({ id: connectors.id, voiceConfig: connectors.voiceConfig })
    .from(connectors)
    .where(and(eq(connectors.userId, userId), isNull(connectors.deletedAt), isNotNull(connectors.voiceConfig)));
  let moved = 0;
  for (const row of rows) {
    const read = readStoredVoice(row.voiceConfig, "connector_engine_switch", storedVoiceRow("connector", row, { userId }));
    if (!read.v1 || isStoredV2(read) || read.v1.engine !== "auto") continue;
    const next = voiceAfterEngineSwitch(read.v1, from, to);
    if (JSON.stringify(next) === JSON.stringify(read.v1)) continue;
    await tx.update(connectors).set({ voiceConfig: next, updatedAt: new Date() }).where(eq(connectors.id, row.id));
    moved++;
  }
  return moved;
}
