import { sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { currentOutboundVoice, voiceForViewer } from "@/lib/voice/store";
import { browserOutboundAgent } from "@/lib/voice/voice-slugs";
import { currentOutboundPersona } from "@/lib/persona/store";
import { and, eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { AGENT_ON_CALL, deleteAgent } from "@/lib/call-centres-api/dial-check";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { db } from "@/lib/db";
import { campaigns, outboundAgents } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { withoutToolsStore } from "@/lib/tools/store";
import { currentAgentMission, managedInAppFlag, withoutMissionStore } from "@/lib/mission/store";
import { planOutboundAgentPatch } from "@/lib/outbound-agents/patch";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

interface Ctx {
  params: Promise<{ id: string }>;
}

async function loadOwned(userId: string, id: string) {
  const [a] = await db
    .select()
    .from(outboundAgents)
    .where(and(eq(outboundAgents.id, id), eq(outboundAgents.userId, userId)))
    .limit(1);
  return a ?? null;
}

async function countCampaigns(agentId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(campaigns)
    .where(eq(campaigns.agentId, agentId));
  return row?.count ?? 0;
}

// GET — détail d'un agent.
export async function GET(req: NextRequest, ctx: Ctx) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await ctx.params;
  const agent = await loadOwned(r.userId, id);
  if (!agent)
    return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({
    agent: browserOutboundAgent({
      ...withoutMissionStore(withoutToolsStore(agent)),
      voiceConfig: voiceForViewer(currentOutboundVoice(agent.voiceConfig, agent), await sessionIsAdmin()),
      personaConfig: currentOutboundPersona(agent.personaConfig, agent),
      // M2a: the stored sales mission (null when unset). Only this GET and the
      // PATCH below return it; every other route strips it.
      mission: currentAgentMission(agent.mission),
      campaignCount: await countCampaigns(agent.id),
      ...managedInAppFlag(agent.mission),
    }),
  });
}

// PATCH — mise à jour des champs éditables d'un agent.
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Site guard (lib/api/site-guard.ts, reception + leads only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(r.userId, ["reception", "leads"]);
  if (siteRefusal) return siteRefusal;
  // Plan gate (same rule as the UI): admins, or plans with outbound_campaigns.
  const planGate = await outboundCampaignsGate();
  if (planGate) return planGate;

  const { id } = await ctx.params;
  const agent = await loadOwned(r.userId, id);
  if (!agent)
    return NextResponse.json({ error: "not_found" }, { status: 404 });

  // body optionnel : patch partiel mergé sur l'agent existant.
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // The raw body → the stored columns (legacy fields, voice, persona, and
  // the M2a mission): one pure function, also run by the gate tests.
  const isAdmin = await sessionIsAdmin();
  const plan = planOutboundAgentPatch(body, agent, isAdmin);
  if ("error" in plan) {
    return NextResponse.json(plan.error.body, { status: plan.error.status });
  }

  const [updated] = await db
    .update(outboundAgents)
    .set({ ...plan.set, updatedAt: sql`now()` })
    .where(eq(outboundAgents.id, agent.id))
    .returning();

  return NextResponse.json({
    agent: browserOutboundAgent({
      ...withoutMissionStore(withoutToolsStore(updated)),
      voiceConfig: voiceForViewer(currentOutboundVoice(updated.voiceConfig, updated), isAdmin),
      personaConfig: currentOutboundPersona(updated.personaConfig, updated),
      // Same key and shape as the GET, so the screen re-reads the stored mission after a save.
      mission: currentAgentMission(updated.mission),
      campaignCount: await countCampaigns(agent.id),
    }),
  });
}

// DELETE — suppression d'un agent. Les campagnes liées voient leur `agentId`
// passer à NULL (onDelete: set null) ; on les compte pour info dans la réponse.
// An agent of the call-centres app is not deleted during one of its calls: 409.
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Site guard (lib/api/site-guard.ts, reception + leads only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(r.userId, ["reception", "leads"]);
  if (siteRefusal) return siteRefusal;
  // Plan gate (same rule as the UI): admins, or plans with outbound_campaigns.
  const planGate = await outboundCampaignsGate();
  if (planGate) return planGate;

  const { id } = await ctx.params;
  const agent = await loadOwned(r.userId, id);
  if (!agent)
    return NextResponse.json({ error: "not_found" }, { status: 404 });

  const detached = await countCampaigns(agent.id);
  if (!(await deleteAgent(agent))) return NextResponse.json({ error: AGENT_ON_CALL }, { status: 409 });

  await logEvent({
    source: "web",
    event: "outbound_agent_deleted",
    message: `Agent sortant supprimé: ${agent.name}`,
    userId: r.userId,
    metadata: { agentId: agent.id, detachedCampaigns: detached },
  });

  return NextResponse.json({ ok: true, detachedCampaigns: detached });
}
