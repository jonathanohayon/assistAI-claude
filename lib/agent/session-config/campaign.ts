// The /api/agent/campaign-config handler, MOVED VERBATIM from its route file (A3) so the
// legacy route and the single session-config route run the SAME code: the
// legacy response stays byte-identical. SERVER-ONLY.

import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { effectiveSpokenLanguages } from "@/lib/persona/languages";
import { outboundSessionInstructions } from "@/lib/agent/session-instructions";
import { campaignCall } from "@/lib/agent/session-config/campaign-call";
import { servedLanguageRule } from "@/lib/agent/call-language-rule";
import { voiceEngineOf } from "@/lib/voice/choice";
import { eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { mayServe } from "@/lib/call-centres-api/dial-check";
import { CALL_CENTRES_SITE } from "@/lib/call-centres-api/site";
import { db } from "@/lib/db";
import { campaignContacts, campaigns, outboundAgents } from "@/lib/db/schema";
import { getCampaignGoalFramings } from "@/lib/settings";
import type { AgentPersonality } from "@/lib/voice-tuning";
import { outboundEngineFields } from "@/lib/agent/session-config/outbound-engine-fields";
import { outboundModel, servedOutboundVoice } from "@/lib/voice/serve";
import { outboundCallFeatures, outboundToolFields } from "@/lib/tools/adapters";
import { capabilityInputsFor } from "@/lib/tools/load";
import { outboundCapabilities } from "@/lib/tools/store";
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

  const [found] = await db
    .select({ campaign: campaigns, site: sql<string | null>`(SELECT owner.site FROM users owner WHERE owner.id = ${campaigns}.user_id)` })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  const campaign = found?.campaign;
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
  // Knowledge S5: the ACCOUNT's company sheet, only when the server switch
  // OUTBOUND_COMPANY_SHEET is on for this account (off = null = today).
  const accountSheet = await accountSheetForOutbound(campaign.userId);
  // Tools (T1): the same function as the receptionist and the screen.
  const toolInputs = await capabilityInputsFor(campaign.userId);
  const { capabilities } = outboundCapabilities(agent?.toolsConfig ?? null, toolInputs.account, toolInputs.plan);
  // Framings de prompt éditables par l'admin (override des défauts par preset).
  const framings = await getCampaignGoalFramings();
  const { persona, greetingInstructions, instructionsInput } = campaignCall({ campaign, agent, contact, accountSheet, framings });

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
    ...instructionsInput,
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

  // The call-centres app: served only the texts that open as they should.
  if (found.site === CALL_CENTRES_SITE && !(await mayServe({ campaign, agent, contact, accountSheet, framings }, { greetingInstructions, instructions }))) {
    return NextResponse.json({ error: "call_not_allowed" }, { status: 409 });
  }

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
