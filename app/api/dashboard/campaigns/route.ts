import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import {
  campaignContacts,
  campaigns,
  outboundAgents,
} from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { fromNumberNotOwnedResponse, ownedFromNumber } from "@/lib/campaigns/from-number";
import { dispatchMode } from "@/lib/campaigns/dispatch-mode";
import { newCampaignSiteRefusal, outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { createGoalPreset, presetGateRefusal } from "@/lib/campaigns/preset-gate";
import { outboundBookingActive } from "@/lib/campaigns/preset-gate-load";
import {
  normalizeConcurrency,
  normalizeRetryRules,
  planCallWindow,
} from "@/lib/campaigns/validate";
import { planCreateExtractionSchema } from "@/lib/campaigns/extraction-cap";
import { campaignForBrowser } from "@/lib/campaigns/managed-campaign";
import { siteOnlyRefusal } from "@/lib/api/site-guard";
import { isCallCentresAppAgent, MANAGED_IN_APP } from "@/lib/mission/store";

// Valide qu'un agentId fourni appartient bien au tenant. Renvoie l'id si OK,
// sinon null (campagne sans agent → le worker retombera sur la persona
// embarquée tant que la Phase 3 n'a pas retiré la colonne).
async function validateAgentId(
  userId: string,
  raw: unknown,
): Promise<string | null | typeof MANAGED_IN_APP> {
  if (typeof raw !== "string" || !raw) return null;
  const [a] = await db
    .select({ id: outboundAgents.id, mission: outboundAgents.mission })
    .from(outboundAgents)
    .where(and(eq(outboundAgents.id, raw), eq(outboundAgents.userId, userId)))
    .limit(1);
  // An agent of the call-centres app calls for that app's campaigns only.
  if (a && isCallCentresAppAgent(a.mission)) return MANAGED_IN_APP;
  return a?.id ?? null;
}

// GET — liste des campagnes du tenant + stats agrégées par campagne.
export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const rows = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.userId, r.userId))
    .orderBy(desc(campaigns.createdAt));

  const ids = rows.map((c) => c.id);
  // Rollup des contacts par campagne (total / file / terminés / connectés).
  const statRows = ids.length
    ? await db
        .select({
          campaignId: campaignContacts.campaignId,
          total: sql<number>`count(*)::int`,
          queued: sql<number>`count(*) filter (where status = 'queued')::int`,
          inFlight: sql<number>`count(*) filter (where status in ('claimed','calling'))::int`,
          done: sql<number>`count(*) filter (where status in ('completed','failed','no_answer','voicemail','busy','skipped'))::int`,
          connected: sql<number>`count(*) filter (where status = 'completed')::int`,
        })
        .from(campaignContacts)
        .where(inArray(campaignContacts.campaignId, ids))
        .groupBy(campaignContacts.campaignId)
    : [];
  const statMap = new Map(statRows.map((s) => [s.campaignId, s]));

  const result = rows.map((c) => {
    const s = statMap.get(c.id);
    const total = s?.total ?? 0;
    const connected = s?.connected ?? 0;
    return {
      ...campaignForBrowser(c),
      stats: {
        total,
        queued: s?.queued ?? 0,
        inFlight: s?.inFlight ?? 0,
        done: s?.done ?? 0,
        connected,
        conversion: total > 0 ? Math.round((connected / total) * 100) : 0,
      },
    };
  });

  // CAMPAIGN_DISPATCH as a viewer-safe word (never the env name/value), so the
  // launch screen knows before the click whether a start will dial.
  return NextResponse.json({ campaigns: result, dispatchMode: dispatchMode() });
}

// POST — création d'une campagne (status draft).
export async function POST(req: NextRequest) {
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
  // SITE11: no new campaign on a reception account once leads is live.
  const wrongSite = await newCampaignSiteRefusal(r.userId);
  if (wrongSite) return wrongSite;

  const parsed = await parseJsonBody<Record<string, unknown>>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 160)
      : "";
  if (!name)
    return NextResponse.json({ error: "name_required" }, { status: 400 });

  // A new list above the cap → 400, never a silent slice.
  const extraction = planCreateExtractionSchema(body.extractionSchema);
  if (!extraction.ok) return NextResponse.json(extraction.body, { status: extraction.status });

  // A call-window timezone that is not an IANA zone → 400, nothing written
  // (never replaced by another zone: the campaign would call at wrong hours).
  const callWindow = planCallWindow(body.callWindow);
  if (!callWindow.ok) return NextResponse.json(callWindow.body, { status: callWindow.status });

  // The caller id must be one of the account's OWN numbers (for an admin via
  // ?asUserId: the target's): lib/campaigns/from-number.ts, the same rule as
  // the edit and the dial. Not owned → 400, nothing written. "" = default.
  const from = await ownedFromNumber(r.userId, body.fromNumber);
  if (!from.ok) return fromNumberNotOwnedResponse();
  const fromNumber = from.fromNumber;

  // M2d: admin-only presets + book_for_seller needs effective booking.
  // An absent goalPreset creates "custom", never an admin-only preset.
  const goalPreset = createGoalPreset(body);
  const agentId = await validateAgentId(r.userId, body.agentId);
  if (agentId === MANAGED_IN_APP) return NextResponse.json({ error: MANAGED_IN_APP }, { status: 409 });
  const refusal = await presetGateRefusal({
    preset: goalPreset,
    presetChanged: true,
    agentChanged: false,
    isAdmin: await sessionIsAdmin(),
    bookingActive: () => outboundBookingActive(r.userId, agentId),
  });
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  const [created] = await db
    .insert(campaigns)
    .values({
      userId: r.userId,
      name,
      goalPreset,
      objective:
        typeof body.objective === "string" ? body.objective.slice(0, 4000) : "",
      successCriteria:
        typeof body.successCriteria === "string"
          ? body.successCriteria.slice(0, 4000)
          : "",
      status: "draft",
      fromNumber,
      agentId,
      extractionSchema: extraction.schema,
      concurrency: normalizeConcurrency(body.concurrency),
      retryRules: normalizeRetryRules(body.retryRules),
      callWindow: callWindow.callWindow,
    })
    .returning();

  await logEvent({
    source: "web",
    event: "campaign_created",
    message: `Campagne créée: ${name}`,
    userId: r.userId,
    metadata: { campaignId: created.id, goalPreset: created.goalPreset },
  });

  return NextResponse.json({ campaign: created }, { status: 201 });
}
