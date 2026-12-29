// The /api/agent/campaign-config handler, MOVED VERBATIM from its route file (A3) so the
// legacy route and the single session-config route run the SAME code: the
// legacy response stays byte-identical. SERVER-ONLY.

import { outboundKnowledgeText } from "@/lib/knowledge/outbound-sheet";
import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { knowledgeFromOutbound } from "@/lib/knowledge/adapters";
import { outboundKnowledgeParts } from "@/lib/knowledge/render";
import { OPENING_UNAVAILABLE, outboundDisclosureFor } from "@/lib/agent/outbound-disclosure-load";
import { outboundGreetingWithDisclosure } from "@/lib/persona/outbound-disclosure";
import { effectiveSpokenLanguages } from "@/lib/persona/languages";
import { outboundSessionInstructions } from "@/lib/agent/session-instructions";
import { servedLanguageRule } from "@/lib/agent/call-language-rule";
import { voiceEngineOf } from "@/lib/voice/choice";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { campaignContacts, campaigns, outboundAgents } from "@/lib/db/schema";
import { buildCampaignGreeting } from "@/lib/campaigns/prompt";
import { getCampaignGoalFramings } from "@/lib/settings";
import type { AgentPersonality } from "@/lib/voice-tuning";
import { outboundEngineFields } from "@/lib/agent/session-config/outbound-engine-fields";
import { outboundModel, servedOutboundVoice } from "@/lib/voice/serve";
import { outboundCallFeatures, outboundToolFields } from "@/lib/tools/adapters";
import { capabilityInputsFor } from "@/lib/tools/load";
import { outboundCapabilities } from "@/lib/tools/store";
import { campaignGoalFields, missionFromCampaign } from "@/lib/mission/adapters";
import { toEngineSettings } from "@/lib/voice/engine";
import { decideEngineSafely, decideSalesEngine, LIVE_ENGINE_ALERT, type EngineFx } from "@/lib/engine-override-load";
import { guardCallLanguageSafely } from "@/lib/engine-language-guard-load";
import { receptionistVoiceOnFallback } from "@/lib/voice/language-fallback-voice";
import { voiceOnEngine } from "@/lib/voice/override-voice";

// GET /api/agent/campaign-config?campaignId=&contactId=  (x-internal-secret)
// Config runtime servie au worker pour un appel sortant donné. Même forme
// que /api/agent/config (le worker réutilise le même parser, tout en `?? default`).

export async function handleCampaignConfig(req: NextRequest, engineFx: EngineFx = {}): Promise<Response> {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const campaignId = req.nextUrl.searchParams.get("campaignId") ?? "";
  const contactId = req.nextUrl.searchParams.get("contactId") ?? "";
  if (!campaignId || !contactId) {
    return NextResponse.json({ error: "missing_params" }, { status: 400 });
  }

  const [campaign] = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!campaign) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }
  const [contact] = await db
    .select()
    .from(campaignContacts)
    .where(eq(campaignContacts.id, contactId))
    .limit(1);
  if (!contact) {
    return NextResponse.json({ error: "contact_not_found" }, { status: 404 });
  }

  // Phase 2 : la persona vient de l'agent réutilisable associé (si présent).
  // Fallback sur la persona embarquée (campagnes pré-Phase 2 non encore
  // reliées à un agent). Le critère de succès est désormais niveau campagne.
  const agent = campaign.agentId
    ? ((
        await db
          .select()
          .from(outboundAgents)
          .where(eq(outboundAgents.id, campaign.agentId))
          .limit(1)
      )[0] ?? null)
    : null;
  // Knowledge (brick S1): the agent's facts and instructions through the
  // Knowledge contract — identical text to before (route snapshots).
  const agentKnowledge = outboundKnowledgeParts(knowledgeFromOutbound(agent ?? null));
  // Knowledge S5: the ACCOUNT's company sheet, only when the server switch
  // OUTBOUND_COMPANY_SHEET is on for this account (off = null = today).
  const accountSheet = await accountSheetForOutbound(campaign.userId);
  // Tools (T1): the same function as the receptionist and the screen.
  const toolInputs = await capabilityInputsFor(campaign.userId);
  const { capabilities } = outboundCapabilities(agent?.toolsConfig ?? null, toolInputs.account, toolInputs.plan);
  // Mission (M1): the campaign's goal through the Mission contract —
  // identical instructions (route snapshots).
  const goal = campaignGoalFields(missionFromCampaign(campaign));
  const persona = agent
    ? {
        agentName: agent.agentName,
        voice: agent.voice,
        language: agent.language,
        instructions: agentKnowledge.instructions,
        greeting: agent.greeting,
        knowledge: outboundKnowledgeText(agentKnowledge.knowledge, accountSheet),
        successCriteria: goal.successCriteria,
      }
    : {
        // Campagne sans agent associé : défauts sûrs (la persona embarquée
        // n'existe plus depuis la Phase 3). Objectif + critère de succès
        // restent injectés dans le prompt via la campagne.
        agentName: "Sarah",
        voice: "marin",
        language: "fr",
        successCriteria: goal.successCriteria,
        ...(accountSheet ? { knowledge: outboundKnowledgeText("", accountSheet) } : {}),
      };
  // Framings de prompt éditables par l'admin (override des défauts par preset).
  const framings = await getCampaignGoalFramings();
  const baseGreeting = buildCampaignGreeting({ persona }, {
    contactName: contact.contactName,
    phoneNumber: contact.phoneNumber,
    vars: contact.vars,
  });
  // Outbound AI disclosure (Persona P5), OFF unless enabled on the agent
  // (admins only for now). Off = today's greeting and instructions. On the
  // call-centres app's site, its fixed opening; no opening = no call.
  const disclosure = outboundDisclosureFor(toolInputs.site, campaign.userId, agent);
  if (!disclosure) return NextResponse.json({ error: OPENING_UNAVAILABLE }, { status: 409 });
  const greetingInstructions = outboundGreetingWithDisclosure(baseGreeting, disclosure, {
    language: persona.language || "fr",
    agentName: (persona.agentName || "Sarah").trim(),
  });

  // Voice contract (V2), served as `voiceConfig` (`voice` is the legacy voice
  // id the live worker reads). The legacy fields stay until worker V2 is live.
  const todayVoice = servedOutboundVoice({
    voice: persona.voice || "marin",
    personality: agent?.personality as AgentPersonality | null | undefined,
    noiseReductionLevel: agent?.noiseReductionLevel ?? null,
  });
  // E2: the admin engine override of the sales product (OpenAI models only;
  // the receptionist's engine columns are not a sales setting). No override
  // (or an ignored one) → apply false → today's voice, untouched.
  // Fail-open: a throw inside the decision → apply false (today's bytes) + one alert.
  const salesToday = { engine: "openai" as const, model: outboundModel() };
  const engineAlert = engineFx.alert ?? LIVE_ENGINE_ALERT;
  const { decision: engineDecision } = await decideEngineSafely(
    () => decideSalesEngine("campaign", campaign.userId, persona.language || "fr", salesToday, engineAlert, engineFx.deps),
    { path: "campaign", alert: engineAlert, today: salesToday },
  );
  const decidedVoice = engineDecision.apply ? voiceOnEngine(todayVoice, engineDecision) : todayVoice;
  // ENGINE × LANGUAGE guard (VP rule): the same guard as inbound, on the
  // agent's language; sales honours OpenAI only, so the fallback is an OpenAI
  // model or none (today's engine kept + one alert). Fail-open.
  const { voice: voiceConfig, languages: engineLanguageTable } = await guardCallLanguageSafely({
    path: "campaign",
    userId: campaign.userId,
    voice: decidedVoice,
    language: persona.language || "fr",
    openaiModel: outboundModel(),
    alert: engineAlert,
    deps: engineFx.deps,
    remap: (fb) => receptionistVoiceOnFallback(decidedVoice, fb),
  });

  const engine = toEngineSettings(voiceConfig, { defaultModel: outboundModel() });

  // The session instructions: ONE pure function (also used by the prompt
  // preview) — campaign framing, spoken languages (P4), disclosure (P5).
  // Built AFTER the engine decision (voice v2: the language block will name
  // the languages of the SERVED engine). Pure; its inputs are all read above
  // and never written in between, so the text is unchanged.
  const instructions = outboundSessionInstructions({
    campaign: { goalPreset: goal.goalPreset, objective: goal.objective, persona },
    contact: { contactName: contact.contactName, phoneNumber: contact.phoneNumber, vars: contact.vars },
    framings,
    primaryLanguage: persona.language || "fr",
    spokenLanguages: effectiveSpokenLanguages(agent?.personaConfig),
    baseGreeting,
    disclosure,
    // Voice v2: the rule names the SERVED engine's languages and the admin's lock.
    languageRule: servedLanguageRule({
      primary: persona.language || "fr",
      spoken: effectiveSpokenLanguages(agent?.personaConfig),
      engine: voiceEngineOf(voiceConfig),
      model: engine.model,
      table: engineLanguageTable,
      lock: engine.voiceProfile.languageLock,
    }),
  });

  return NextResponse.json({
    voiceConfig,
    instructions,
    greetingInstructions,
    agentName: (persona.agentName || "Sarah").trim(),
    // Legacy engine fields, built through the contract (identical to before).
    // Voice v2 (5a): no `temperature` / `reactivite` (dead, read by no worker); stored values kept.
    ...outboundEngineFields(engine),
    primaryLanguage: persona.language || "fr",
    greetingFallbackTemplate: "",
    // Tools (T1): no calendar / CRM / WhatsApp on an outbound call (until T4).
    features: outboundCallFeatures(capabilities),
    // T4: account id + transfer number, only when a tool is active (off = today).
    ...outboundToolFields(capabilities, campaign.userId, toolInputs.account.transferNumber),
    campaign: {
      id: campaign.id,
      contactId: contact.id,
      goalPreset: campaign.goalPreset,
    },
    updatedAt: new Date().toISOString(),
  });
}
