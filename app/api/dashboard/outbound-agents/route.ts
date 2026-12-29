import { desc, eq, inArray, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { newCampaignSiteRefusal, outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { outboundVoiceConfigAfterLegacy, outboundVoiceConfigUpdates } from "@/lib/voice/route-writes";
import { currentOutboundVoice, voiceForViewer } from "@/lib/voice/store";
import { browserOutboundAgent } from "@/lib/voice/voice-slugs";
import { currentOutboundPersona, outboundPersonaAfterLegacy, outboundPersonaUpdates } from "@/lib/persona/store";
import { db } from "@/lib/db";
import { campaigns, outboundAgents } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { withoutToolsStore } from "@/lib/tools/store";
import { managedInAppFlag, withoutMissionStore } from "@/lib/mission/store";
import { normalizeAgentFields } from "@/lib/outbound-agents/validate";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

// GET — liste des agents sortants du tenant + nb de campagnes qui les utilisent.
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
    .from(outboundAgents)
    .where(eq(outboundAgents.userId, r.userId))
    .orderBy(desc(outboundAgents.createdAt));

  const ids = rows.map((a) => a.id);
  const usageRows = ids.length
    ? await db
        .select({
          agentId: campaigns.agentId,
          count: sql<number>`count(*)::int`,
        })
        .from(campaigns)
        .where(inArray(campaigns.agentId, ids))
        .groupBy(campaigns.agentId)
    : [];
  const usage = new Map(usageRows.map((u) => [u.agentId, u.count]));

  const isAdmin = await sessionIsAdmin();
  return NextResponse.json({
    // #666: the voice by its slug (browserOutboundAgent); a save maps it back (lib/voice/route-writes.ts).
    agents: rows.map((a) => browserOutboundAgent({
      ...withoutMissionStore(withoutToolsStore(a)),
      voiceConfig: voiceForViewer(currentOutboundVoice(a.voiceConfig, a), isAdmin),
      personaConfig: currentOutboundPersona(a.personaConfig, a),
      campaignCount: usage.get(a.id) ?? 0,
      ...managedInAppFlag(a.mission),
    })),
  });
}

// POST — création d'un agent sortant.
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
  // SITE11 (VP): no new outbound agent on a reception account once leads is live.
  const wrongSite = await newCampaignSiteRefusal(r.userId);
  if (wrongSite) return wrongSite;

  // body optionnel : normalizeAgentFields applique des défauts sur tout.
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const fields = normalizeAgentFields(body);

  // Voice contract (V5, write-alongside): a `voiceConfig` sets the legacy
  // voice columns too; otherwise the voice is derived from them.
  const voiceCols = {
    voice: fields.voice ?? null,
    personality: fields.personality ?? null,
    noiseReductionLevel: fields.noiseReductionLevel ?? null,
    voiceConfig: null,
  };
  const voiceWrite = outboundVoiceConfigUpdates(body, voiceCols, await sessionIsAdmin());
  if (voiceWrite && "error" in voiceWrite) {
    return NextResponse.json(voiceWrite.error.body, { status: voiceWrite.error.status });
  }
  const voiceFields = voiceWrite ? voiceWrite.updates : { voiceConfig: outboundVoiceConfigAfterLegacy(voiceCols, {}) };

  // Persona contract (P3, write-alongside), same rules as the receptionist.
  const personaCols = {
    agentName: fields.agentName ?? null,
    language: fields.language ?? null,
    greeting: fields.greeting ?? null,
    personaConfig: null,
  };
  const personaWrite = outboundPersonaUpdates(body, personaCols, await sessionIsAdmin());
  if (personaWrite && "error" in personaWrite) {
    return NextResponse.json(personaWrite.error.body, { status: personaWrite.error.status });
  }
  const personaFields = personaWrite
    ? personaWrite.updates
    : { personaConfig: outboundPersonaAfterLegacy(personaCols, {}) };

  const [created] = await db
    .insert(outboundAgents)
    .values({ userId: r.userId, ...fields, ...voiceFields, ...personaFields })
    .returning();

  await logEvent({
    source: "web",
    event: "outbound_agent_created",
    message: `Agent sortant créé: ${created.name}`,
    userId: r.userId,
    metadata: { agentId: created.id },
  });

  const isAdmin = await sessionIsAdmin();
  return NextResponse.json(
    {
      agent: browserOutboundAgent({
        ...withoutMissionStore(withoutToolsStore(created)),
        voiceConfig: voiceForViewer(currentOutboundVoice(created.voiceConfig, created), isAdmin),
        personaConfig: currentOutboundPersona(created.personaConfig, created),
        campaignCount: 0,
      }),
    },
    { status: 201 },
  );
}
