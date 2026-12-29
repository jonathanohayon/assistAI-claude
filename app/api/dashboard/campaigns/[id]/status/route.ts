import { and, eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { OPENING_UNAVAILABLE, outboundCallRefused } from "@/lib/agent/outbound-disclosure-load";
import { db } from "@/lib/db";
import { campaignContacts, campaigns, outboundAgents, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { dispatchDueJobs } from "@/lib/campaigns/dispatch";
import type { DispatchMode } from "@/lib/campaigns/dispatch-mode";
import type { CampaignStatus } from "@/lib/campaigns/constants";
import { siteOnlyRefusal } from "@/lib/api/site-guard";
import { managedAgentRefusal } from "@/lib/campaigns/managed-agent";
import { notTestContactSql } from "@/lib/campaigns/test-contact";
import { EVENT_FAMILIES, familyEvent } from "@/lib/event-classes";

// The actions are the campaign_<action> event family (lib/event-classes.ts): one list.
type CampaignAction = (typeof EVENT_FAMILIES)["campaign"][number];
const isCampaignAction = (a: string): a is CampaignAction => (EVENT_FAMILIES.campaign as readonly string[]).includes(a);

interface Ctx {
  params: Promise<{ id: string }>;
}

// Transitions autorisées par action. `start` accepte aussi une campagne
// terminée/archivée → relance (les contacts non aboutis sont re-mis en file).
const TRANSITIONS: Record<CampaignAction, { from: CampaignStatus[]; to: CampaignStatus }> = {
  start: { from: ["draft", "paused", "completed", "archived"], to: "running" },
  pause: { from: ["running"], to: "paused" },
  complete: { from: ["running", "paused", "draft"], to: "completed" },
  archive: { from: ["completed", "draft", "paused"], to: "archived" },
};

// POST { action: "start"|"pause"|"complete"|"archive" } — change le statut.
export async function POST(req: NextRequest, ctx: Ctx) {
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
  const parsed = await parseJsonBody<{ action?: string }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const action = body.action ?? "";
  const rule = isCampaignAction(action) ? TRANSITIONS[action] : undefined;
  if (!rule || !isCampaignAction(action))
    return NextResponse.json({ error: "invalid_action" }, { status: 400 });

  const [row] = await db
    .select({ campaign: campaigns, site: users.site, mission: outboundAgents.mission })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .leftJoin(outboundAgents, eq(outboundAgents.id, campaigns.agentId))
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, r.userId)))
    .limit(1);
  const campaign = row?.campaign;
  if (!campaign)
    return NextResponse.json({ error: "not_found" }, { status: 404 });

  if (!rule.from.includes(campaign.status as CampaignStatus))
    return NextResponse.json(
      { error: "invalid_transition", from: campaign.status, action },
      { status: 409 },
    );

  if (rule.to === "running") {
    const managed = managedAgentRefusal(row.mission);
    if (managed) return managed;
  }

  const patch: Record<string, unknown> = {
    status: rule.to,
    updatedAt: sql`now()`,
  };
  if (rule.to === "running" && !campaign.startedAt) patch.startedAt = sql`now()`;
  if (rule.to === "completed") patch.completedAt = sql`now()`;

  // Before anything is written: a campaign whose every call would be refused.
  if (rule.to === "running" && (await outboundCallRefused(row.site, r.userId, campaign.agentId)))
    return NextResponse.json({ error: OPENING_UNAVAILABLE, ...(campaign.agentId ? {} : { noAgent: true }) }, { status: 409 });

  // Relance d'une campagne terminée/archivée : on re-met en file les contacts
  // non aboutis (échec / pas de réponse / messagerie / occupé / ignoré). Les
  // contacts déjà connectés ('completed') restent terminés.
  const isRelaunch =
    action === "start" &&
    (campaign.status === "completed" || campaign.status === "archived");
  if (isRelaunch) {
    patch.completedAt = null;
    await db
      .update(campaignContacts)
      .set({ status: "queued", claimedAt: null, nextAttemptAt: null })
      .where(
        and(
          eq(campaignContacts.campaignId, id),
          sql`status in ('failed','no_answer','voicemail','busy','skipped')`,
          // A test call's contact is never dialled by the campaign (lib/campaigns/test-contact.ts).
          notTestContactSql(),
        ),
      );
  }

  const [updated] = await db
    .update(campaigns)
    .set(patch)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, r.userId)))
    .returning();

  await logEvent({
    source: "web",
    event: familyEvent("campaign", action),
    message: `Campagne ${campaign.name} → ${rule.to}`,
    userId: r.userId,
    metadata: { campaignId: id, action, status: rule.to },
  });

  // Au démarrage, on compose immédiatement les contacts dus (dans la fenêtre
  // horaire). Le cron /api/cron/campaign-dispatch prend le relais ensuite.
  let dispatch: { claimed: number; dialed: number; failed: number } | { error: string } | undefined;
  // CAMPAIGN_DISPATCH: off / dry → the start dials nothing; the screen says
  // so from `dispatchMode` (a viewer-safe word, never the env name or value).
  let mode: DispatchMode | undefined;
  if (rule.to === "running") {
    try {
      const limit = Math.min(Math.max(campaign.concurrency || 3, 1), 50);
      // Only THIS campaign: claimCampaignJobs used to take every running
      // campaign of every account on a start.
      const r = await dispatchDueJobs(limit, "start", {}, { campaignId: id });
      mode = "mode" in r ? r.mode : "on";
      dispatch = { claimed: r.claimed, dialed: r.dialed, failed: r.failed };
    } catch (e) {
      // A raw exception can carry a provider's text: logged here, a code to the browser.
      console.error("[campaign start] dispatch failed:", e instanceof Error ? e.message : e);
      dispatch = { error: "dispatch_failed" };
    }
  }

  return NextResponse.json({ campaign: updated, dispatch, ...(mode ? { dispatchMode: mode } : {}) });
}
