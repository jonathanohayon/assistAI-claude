// SERVER-ONLY. Does the account have at least one live agent (connectors
// row, not soft-deleted) with its OWN voice (connectors.voice_config set)?
// Such an agent does not follow a change of the account's voice, so the
// admin view says so under the voice control (VoiceBrick,
// OwnVoiceAgentsNote). Computed on the server and passed as a prop: the
// browser never reads connectors for it.

import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectors } from "@/lib/db/schema";

/** The ONE query: at most one row, only live connectors with their own voice. */
export function ownVoiceAgentsSelect(userId: string) {
  return db
    .select({ id: connectors.id })
    .from(connectors)
    .where(and(eq(connectors.userId, userId), isNull(connectors.deletedAt), isNotNull(connectors.voiceConfig)))
    .limit(1);
}

export type OwnVoiceAgentsQuery = (userId: string) => Promise<readonly unknown[]>;

const dbQuery: OwnVoiceAgentsQuery = (userId) => ownVoiceAgentsSelect(userId);

/** True when the account has a live agent with its own voice. Tests inject `query`. */
export async function accountHasOwnVoiceAgents(userId: string, query: OwnVoiceAgentsQuery = dbQuery): Promise<boolean> {
  return (await query(userId)).length > 0;
}
