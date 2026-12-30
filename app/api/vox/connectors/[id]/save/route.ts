// PATCH /api/vox/connectors/[id]/save — ONE request, ONE transaction for a
// vox agent and its voice (the agent page's one save bar). Body
// { agent, voice? }; `voice` absent = today's connector PATCH exactly.
// Contract: lib/connectors/agent-save-contract.ts; order, guards and the
// transaction: lib/connectors/agent-save.ts. Today's two routes
// (PATCH /api/dashboard/connectors/[id], PATCH /api/vox/connectors/[id]/voice)
// stay as they are.
import type { NextRequest } from "next/server";

import { siteOnlyRefusal } from "@/lib/api/site-guard";
import { voxAgentSave, type AgentSaveDeps } from "@/lib/connectors/agent-save";
import { connectorsWriteGate } from "@/lib/connectors/route-gate";
import { patchConnector } from "@/lib/connectors/write";
import { connectorVoiceDbDeps, connectorVoiceWriteIn, voiceAccountSite } from "@/lib/voice/connector-voice-deps";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

const deps: AgentSaveDeps = {
  gate: (req) => connectorsWriteGate(req),
  siteRefusal: (userId) => siteOnlyRefusal(userId, ["vox"]),
  patch: (a, id, patch, inTx) => patchConnector(a, id, patch, undefined, inTx),
  accountSite: voiceAccountSite,
  voice: connectorVoiceDbDeps,
  writeIn: (tx, userId, connectorId, expected, next) => connectorVoiceWriteIn(tx, userId, connectorId, expected, next),
};

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  return voxAgentSave(req, id, deps);
}
