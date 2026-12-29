// The dashboard places no call with an agent of the call-centres app. SERVER-ONLY.

import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { outboundAgents } from "@/lib/db/schema";
import { isCallCentresAppAgent, MANAGED_IN_APP } from "@/lib/mission/store";

/** The 409 to a start or a test call of a campaign that has such an agent; null = go on. */
export async function managedAgentRefusal(agentId: string | null): Promise<NextResponse | null> {
  if (!agentId) return null;
  const [agent] = await db.select({ mission: outboundAgents.mission }).from(outboundAgents).where(eq(outboundAgents.id, agentId)).limit(1);
  return agent && isCallCentresAppAgent(agent.mission) ? NextResponse.json({ error: MANAGED_IN_APP }, { status: 409 }) : null;
}
