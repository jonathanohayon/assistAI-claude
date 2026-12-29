// The dashboard places no call with an agent of the call-centres app. SERVER-ONLY.

import { NextResponse } from "next/server";

import { isCallCentresAppAgent, MANAGED_IN_APP } from "@/lib/mission/store";

/**
 * The 409 to a start or a test call of a campaign that has such an agent;
 * null = go on. `mission` as the route read it with its campaign (null = no agent).
 */
export function managedAgentRefusal(mission: unknown): NextResponse | null {
  return isCallCentresAppAgent(mission) ? NextResponse.json({ error: MANAGED_IN_APP }, { status: 409 }) : null;
}
