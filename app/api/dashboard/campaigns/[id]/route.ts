import { and, desc, eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  campaignContacts,
  campaignCalls,
  campaigns,
  outboundAgents,
} from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { campaignForBrowser, contactForBrowser, managedCampaignRefusal } from "@/lib/campaigns/managed-campaign";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { withoutToolsStore } from "@/lib/tools/store";
import { withoutMissionStore } from "@/lib/mission/store";
import { planCappedCampaignPatch } from "@/lib/campaigns/patch-plan";
import { fromNumberNotOwnedResponse, ownedFromNumber } from "@/lib/campaigns/from-number";
import { sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { patchPresetGateInput, presetGateRefusal } from "@/lib/campaigns/preset-gate";
import { outboundBookingActive } from "@/lib/campaigns/preset-gate-load";
import { campaignCallPublicColumns, campaignDetailCalls } from "@/lib/campaigns/campaign-call-row";
import { siteOnlyRefusal } from "@/lib/api/site-guard";
import { isCallCentresAppAgent, MANAGED_IN_APP } from "@/lib/mission/store";

interface Ctx {
  params: Promise<{ id: string }>;
}

// Charge une campagne en s'assurant qu'elle appartient au tenant scopé.
async function loadOwned(userId: string, id: string) {
  const [c] = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, userId)))
    .limit(1);
  return c ?? null;
}

// GET — détail campagne + contacts (paginés) + résumé des appels.
export async function GET(req: NextRequest, ctx: Ctx) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await ctx.params;
  const stored = await loadOwned(r.userId, id);
  if (!stored)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const campaign = campaignForBrowser(stored);

  const limit = Math.min(
    Math.max(Number(req.nextUrl.searchParams.get("limit")) || 200, 1),
    1000,
  );

  const contacts = (await db
    .select()
    .from(campaignContacts)
    .where(eq(campaignContacts.campaignId, id))
    .orderBy(desc(campaignContacts.createdAt))
    .limit(limit)).map(contactForBrowser);

  const [counts] = await db
    .select({
      total: sql<number>`count(*)::int`,
      queued: sql<number>`count(*) filter (where status = 'queued')::int`,
      inFlight: sql<number>`count(*) filter (where status in ('claimed','calling'))::int`,
      done: sql<number>`count(*) filter (where status in ('completed','failed','no_answer','voicemail','busy','skipped'))::int`,
      connected: sql<number>`count(*) filter (where status = 'completed')::int`,
    })
    .from(campaignContacts)
    .where(eq(campaignContacts.campaignId, id));

  // `extracted` goes through campaignDetailCalls: never the capture claim
  // internals (pending/token/attempt/claimedAt); {} stays {} (OFF bytes unchanged).
  const calls = campaignDetailCalls(await db
    .select(campaignCallPublicColumns)
    .from(campaignCalls)
    .where(eq(campaignCalls.campaignId, id))
    .orderBy(desc(campaignCalls.createdAt))
    .limit(limit));

  // Agent associé (Phase 2) — sert au preflight (connaissance métier) et à
  // l'affichage. null si la campagne n'a pas encore d'agent.
  const agent = campaign.agentId
    ? ((
        await db
          .select()
          .from(outboundAgents)
          .where(eq(outboundAgents.id, campaign.agentId))
          .limit(1)
      )[0] ?? null)
    : null;

  // Never the raw Tools store: it holds the "ask your agent" secret (T5a).
  // Nor the mission store (M2a): only the agent's own GET returns it.
  return NextResponse.json({ campaign, agent: agent ? withoutMissionStore(withoutToolsStore(agent)) : null, contacts, calls, counts });
}

// PATCH — partial update. What may change depends on the status
// (lib/campaigns/patch-plan.ts): everything while draft/paused, only the call
// window while running (applied on the next dispatcher tick). A refused
// change returns 409 and applies NOTHING — never a silent 200.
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
  const campaign = await loadOwned(r.userId, id);
  if (!campaign)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const managed = managedCampaignRefusal(campaign);
  if (managed) return managed;

  // body optionnel : tous les champs sont facultatifs (patch partiel).
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  // A refused change applies NOTHING: 400 too_many_fields (the extraction
  // schema may not grow past its cap), or 409 (status rule).
  const plan = planCappedCampaignPatch(campaign, body);
  if (!plan.ok && "body" in plan) return NextResponse.json(plan.body, { status: plan.status });
  if (!plan.ok) {
    return NextResponse.json(
      { error: plan.error, fields: plan.fields, status: campaign.status },
      { status: 409 },
    );
  }

  // A CHANGED caller id must be one of the account's own numbers (for an
  // admin via ?asUserId: the target's): lib/campaigns/from-number.ts, the
  // same rule as the create and the dial. Not owned → 400, NOTHING applied.
  // An unchanged re-send is not in `changes` (the dial re-checks it).
  if ("fromNumber" in plan.changes) {
    const from = await ownedFromNumber(r.userId, plan.changes.fromNumber);
    if (!from.ok) return fromNumberNotOwnedResponse();
    plan.changes.fromNumber = from.fromNumber;
  }

  const patch: Record<string, unknown> = { updatedAt: sql`now()`, ...plan.changes };
  if (typeof body.name === "string" && body.name.trim())
    patch.name = body.name.trim().slice(0, 160);

  // A changed agent must belong to the tenant (null = detach).
  if (typeof plan.changes.agentId === "string") {
    const [a] = await db
      .select({ id: outboundAgents.id, mission: outboundAgents.mission })
      .from(outboundAgents)
      .where(
        and(
          eq(outboundAgents.id, plan.changes.agentId),
          eq(outboundAgents.userId, r.userId),
        ),
      )
      .limit(1);
    if (a && isCallCentresAppAgent(a.mission)) return NextResponse.json({ error: MANAGED_IN_APP }, { status: 409 });
    patch.agentId = a?.id ?? null;
  }

  // M2d: admin-only presets + book_for_seller needs effective booking for
  // the agent the campaign will have. Omitting goalPreset keeps the stored one.
  const gate = patchPresetGateInput(campaign, plan.changes, (patch.agentId as string | null | undefined) ?? null);
  const refusal = await presetGateRefusal({
    ...gate,
    isAdmin: await sessionIsAdmin(),
    bookingActive: () => outboundBookingActive(r.userId, gate.agentId),
  });
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  if (campaign.status === "running" && plan.changes.callWindow) {
    await logEvent({
      source: "web",
      event: "campaign_call_window_changed",
      message: "Call window changed on a running campaign (applies on the next dispatcher tick)",
      userId: r.userId,
      metadata: { campaignId: id, callWindow: plan.changes.callWindow },
    });
  }

  const [updated] = await db
    .update(campaigns)
    .set(patch)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, r.userId)))
    .returning();

  return NextResponse.json({ campaign: updated });
}

// DELETE — supprime la campagne (cascade contacts + calls via FK).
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
  const campaign = await loadOwned(r.userId, id);
  if (!campaign)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const managed = managedCampaignRefusal(campaign);
  if (managed) return managed;

  await db
    .delete(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, r.userId)));

  await logEvent({
    source: "web",
    event: "campaign_deleted",
    message: `Campagne supprimée: ${campaign.name}`,
    userId: r.userId,
    metadata: { campaignId: id },
  });

  return NextResponse.json({ ok: true });
}
