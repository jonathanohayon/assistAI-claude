// The one agent an account has in the call-centres app. SERVER-ONLY.
//
// It is the account's outbound_agents row whose `mission` carries the app's
// mark (./agent-row.ts). Any other row of the table is never read nor
// written here. Saves of one account wait for each other on its users row, so
// two at the same instant never make two agents.

import { and, asc, eq, sql } from "drizzle-orm";

import { userIdOnSite } from "@/lib/auth/account-lookup";
import { db } from "@/lib/db";
import { outboundAgents, users, type OutboundAgent } from "@/lib/db/schema";
import { CALL_CENTRES_APP_MARK as APP_MARK } from "@/lib/mission/store";

import type { AgentInput } from "./agent-input";
import { agentFromRow, rowFromAgent, type Agent } from "./agent-row";
import { CALL_CENTRES_SITE } from "./site";

const theAgentOf = (accountId: string) => and(eq(outboundAgents.userId, accountId), sql`${outboundAgents.mission} ->> 'app' = ${APP_MARK}`);

/** The agent's row, for what needs more of it than the app reads. null = no agent saved yet. */
export async function readAgentRow(accountId: string, from: Pick<typeof db, "select"> = db): Promise<OutboundAgent | null> {
  const [row] = await from
    .select()
    .from(outboundAgents)
    .where(theAgentOf(accountId))
    .orderBy(asc(outboundAgents.createdAt), asc(outboundAgents.id))
    .limit(1);
  return row ?? null;
}

/** null = no agent saved yet. */
export async function readAgent(accountId: string): Promise<Agent | null> {
  const row = await readAgentRow(accountId);
  return row && agentFromRow(row);
}

/** The agent as saved, or null when the account is gone. */
export async function saveAgent(accountId: string, input: AgentInput): Promise<Agent | null> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: users.id })
      .from(users)
      .where(userIdOnSite(CALL_CENTRES_SITE, accountId))
      .for("no key update");
    if (!account) return null;
    const [held] = await tx
      .select()
      .from(outboundAgents)
      .where(theAgentOf(account.id))
      .orderBy(asc(outboundAgents.createdAt), asc(outboundAgents.id))
      .limit(1)
      .for("update");
    const row = rowFromAgent(input, held ?? null);
    const [saved] = held
      ? await tx
          .update(outboundAgents)
          .set({ ...row, updatedAt: sql`now()` })
          .where(and(eq(outboundAgents.id, held.id), theAgentOf(account.id)))
          .returning()
      : await tx.insert(outboundAgents).values({ ...row, userId: account.id }).returning();
    return agentFromRow(saved);
  });
}
