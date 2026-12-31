// Keeps stored `tools` in step when a LEGACY setting is written (T3):
// a transfer number saved from the config forms, or a CRM tile toggle.
import { eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs } from "@/lib/db/schema";
import { getTileToggles, setTileTogglesIn, type TileToggles } from "@/lib/tile-toggles";
import { columnsAfterLegacyTransferWrite, currentReceptionistTools } from "@/lib/tools/store";

const jsonb = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;

/** The transaction a config save runs in. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The account's settings a config save reads before it writes them, the row
 * held (FOR UPDATE) until the save ends. Undefined: no settings row.
 */
export async function heldSettings(tx: Tx, userId: string) {
  const [row] = await tx
    .select({
      toolsConfig: agentConfigs.toolsConfig,
      ownerWhatsapp: agentConfigs.ownerWhatsapp,
      transferNumber: agentConfigs.transferNumber,
      transferNumberParked: agentConfigs.transferNumberParked,
      contactConfirmations: agentConfigs.contactConfirmations,
    })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, userId))
    .for("update");
  return row;
}

/**
 * Extra agent_configs updates for a legacy transferNumber write: nothing
 * stays parked, and a stored `tools` is refreshed. {} when the value is the
 * one already served (an OFF transfer switch stays OFF). `row`: heldSettings,
 * in the transaction that writes them.
 */
export async function legacyTransferWriteUpdates(
  tx: Tx,
  userId: string,
  row: Pick<NonNullable<Awaited<ReturnType<typeof heldSettings>>>, "toolsConfig" | "transferNumber" | "transferNumberParked">,
  transferNumber: string,
) {
  const next = columnsAfterLegacyTransferWrite(row, await getTileToggles(userId, tx), transferNumber);
  if (!next) return {};
  return {
    transferNumberParked: null,
    // NULL stays NULL (derived on read); a stored value is refreshed.
    ...(row.toolsConfig == null ? {} : { toolsConfig: jsonb(next.toolsConfig) }),
  };
}

/** A legacy tile-toggles write, plus a stored `tools` refresh, in one transaction. */
export async function setTileTogglesSyncingTools(userId: string, patch: Partial<TileToggles>): Promise<TileToggles> {
  return db.transaction(async (tx) => {
    const toggles = await setTileTogglesIn(tx, userId, patch);
    const [row] = await tx
      .select({
        toolsConfig: agentConfigs.toolsConfig,
        transferNumber: agentConfigs.transferNumber,
        transferNumberParked: agentConfigs.transferNumberParked,
      })
      .from(agentConfigs)
      .where(eq(agentConfigs.userId, userId))
      .for("update");
    if (row && row.toolsConfig != null) {
      await tx
        .update(agentConfigs)
        .set({ toolsConfig: jsonb(currentReceptionistTools(row, toggles)) } as never)
        .where(eq(agentConfigs.userId, userId));
    }
    return toggles;
  });
}
