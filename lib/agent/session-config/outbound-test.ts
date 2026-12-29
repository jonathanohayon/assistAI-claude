// The /api/agent/outbound-test-config handler, MOVED VERBATIM from its route file (A3) so the
// legacy route and the single session-config route run the SAME code: the
// legacy response stays byte-identical. SERVER-ONLY.

import { outboundKnowledgeText } from "@/lib/knowledge/outbound-sheet";
import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { knowledgeFromOutbound } from "@/lib/knowledge/adapters";
import { outboundKnowledgeParts } from "@/lib/knowledge/render";
import { effectiveOutboundDisclosure, outboundGreetingWithDisclosure } from "@/lib/persona/outbound-disclosure";
import { effectiveSpokenLanguages } from "@/lib/persona/languages";
import { outboundSessionInstructions } from "@/lib/agent/session-instructions";
import { servedLanguageRule } from "@/lib/agent/call-language-rule";
import { voiceEngineOf } from "@/lib/voice/choice";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { buildCampaignGreeting } from "@/lib/campaigns/prompt";
import { db } from "@/lib/db";
import { outboundAgents } from "@/lib/db/schema";
import { expiredGraceRefused } from "@/lib/expired-grace-gate";
import { getCampaignGoalFramings } from "@/lib/settings";
import type { AgentPersonality } from "@/lib/voice-tuning";
import { outboundEngineFields } from "@/lib/agent/session-config/outbound-engine-fields";
import { outboundModel, servedOutboundVoice } from "@/lib/voice/serve";
import { outboundCallFeatures, outboundToolFields } from "@/lib/tools/adapters";
import { capabilityInputsFor } from "@/lib/tools/load";
import { outboundCapabilities } from "@/lib/tools/store";
import { campaignGoalFields, OUTBOUND_TEST_MISSION } from "@/lib/mission/adapters";
import { toEngineSettings } from "@/lib/voice/engine";
import { decideEngineSafely, decideSalesEngine, LIVE_ENGINE_ALERT, type EngineFx } from "@/lib/engine-override-load";
import { guardCallLanguageSafely } from "@/lib/engine-language-guard-load";
import { receptionistVoiceOnFallback } from "@/lib/voice/language-fallback-voice";
import { voiceOnEngine } from "@/lib/voice/override-voice";
import { ccTryConfigResponse } from "@/lib/cc-voice-try/config";
import { isCcTryAgentId } from "@/lib/cc-voice-try/policy";

// GET /api/agent/outbound-test-config?agentId=  (x-internal-secret)
// Config runtime servie au worker pour un TEST LIVE d'agent sortant depuis le
// dashboard. Même forme que /api/agent/campaign-config (le worker réutilise le
// même parser), mais bâtie depuis l'agent réutilisable seul — sans campagne ni
// contact : on teste sa voix / persona / connaissance « à blanc ».
export async function handleOutboundTestConfig(req: NextRequest, engineFx: EngineFx = {}): Promise<Response> {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const agentId = req.nextUrl.searchParams.get("agentId") ?? "";
  if (!agentId) {
    return NextResponse.json({ error: "missing_params" }, { status: 400 });
  }
  // The call-center demo's voice try: a fixed agent, not a stored one.
  if (isCcTryAgentId(agentId)) return ccTryConfigResponse(req, agentId);

  const [agent] = await db
    .select()
    .from(outboundAgents)
    .where(eq(outboundAgents.id, agentId))
    .limit(1);
  if (!agent) {
    return NextResponse.json({ error: "agent_not_found" }, { status: 404 });
  }
  // An expired subscription past its grace (lib/expired-grace.ts): refused
  // with the inbound gate's 403 body, on which the worker hangs up
  // (src/config-refusal.ts). No `language` key: the worker's own default.
  if (await expiredGraceRefused(agent.userId)) {
    return NextResponse.json({ error: "trial_exhausted" }, { status: 403 });
  }

  // Knowledge (brick S1): the agent's facts and instructions through the
  // Knowledge contract — identical text to before (route snapshots).
  const agentKnowledge = outboundKnowledgeParts(knowledgeFromOutbound(agent ?? null));
  // Knowledge S5: the account's company sheet, only when the server switch
  // OUTBOUND_COMPANY_SHEET is on for this account (off = null = today).
  const accountSheet = await accountSheetForOutbound(agent.userId);
  // Tools (T1): the same function as the receptionist and the screen.
  const toolInputs = await capabilityInputsFor(agent.userId);
  const { capabilities } = outboundCapabilities(agent.toolsConfig, toolInputs.account, toolInputs.plan);
  // Mission (M1): no campaign goal in a test → preset "sales", so the agent
  // still presents its offer (OUTBOUND_TEST_MISSION, as before).
  const goal = campaignGoalFields(OUTBOUND_TEST_MISSION);
  const persona = {
    agentName: agent.agentName,
    voice: agent.voice,
    language: agent.language,
    instructions: agentKnowledge.instructions,
    greeting: agent.greeting,
    knowledge: outboundKnowledgeText(agentKnowledge.knowledge, accountSheet),
    successCriteria: goal.successCriteria,
  };

  // Pas d'objectif de campagne en test → preset "sales" pour que l'agent
  // présente quand même son offre (sinon il resterait passif). Pas de contact.
  const framings = await getCampaignGoalFramings();
  const baseGreeting = buildCampaignGreeting({ persona }, {});
  // Outbound AI disclosure (Persona P5), OFF unless enabled on the agent
  // (admins only for now). Off = today's greeting and instructions.
  const disclosure = effectiveOutboundDisclosure(agent.personaConfig);
  const greetingInstructions = outboundGreetingWithDisclosure(baseGreeting, disclosure, {
    language: persona.language || "fr",
    agentName: (persona.agentName || "Sarah").trim(),
  });

  // Voice contract (V2), served as `voiceConfig` (`voice` is the legacy voice
  // id the live worker reads). The legacy fields stay until worker V2 is live.
  const todayVoice = servedOutboundVoice({
    voice: persona.voice || "marin",
    personality: agent.personality as AgentPersonality | null | undefined,
    noiseReductionLevel: agent.noiseReductionLevel ?? null,
  });
  // E2: the admin engine override of the sales product (OpenAI models only;
  // the receptionist's engine columns are not a sales setting). No override
  // (or an ignored one) → apply false → today's voice, untouched.
  // Fail-open: a throw inside the decision → apply false (today's bytes) + one alert.
  const salesToday = { engine: "openai" as const, model: outboundModel() };
  const engineAlert = engineFx.alert ?? LIVE_ENGINE_ALERT;
  const { decision: engineDecision } = await decideEngineSafely(
    () => decideSalesEngine("outbound_test", agent.userId, persona.language || "fr", salesToday, engineAlert, engineFx.deps),
    { path: "outbound_test", alert: engineAlert, today: salesToday },
  );
  const decidedVoice = engineDecision.apply ? voiceOnEngine(todayVoice, engineDecision) : todayVoice;
  // ENGINE × LANGUAGE guard (VP rule): the same guard as inbound, on the
  // agent's language; sales honours OpenAI only, so the fallback is an OpenAI
  // model or none (today's engine kept + one alert). Fail-open.
  const { voice: voiceConfig, languages: engineLanguageTable } = await guardCallLanguageSafely({
    path: "outbound_test",
    userId: agent.userId,
    voice: decidedVoice,
    language: persona.language || "fr",
    openaiModel: outboundModel(),
    alert: engineAlert,
    deps: engineFx.deps,
    remap: (fb) => receptionistVoiceOnFallback(decidedVoice, fb),
  });

  const engine = toEngineSettings(voiceConfig, { defaultModel: outboundModel() });

  // The session instructions: ONE pure function (also used by the prompt
  // preview). No campaign in a test → "sales" preset, no contact.
  // Built AFTER the engine decision (voice v2: the language block will name
  // the languages of the SERVED engine). Pure; its inputs are all read above
  // and never written in between, so the text is unchanged.
  const instructions = outboundSessionInstructions({
    campaign: { goalPreset: goal.goalPreset, objective: goal.objective, persona },
    contact: {},
    framings,
    primaryLanguage: persona.language || "fr",
    spokenLanguages: effectiveSpokenLanguages(agent.personaConfig),
    baseGreeting,
    disclosure,
    // Voice v2: the rule names the SERVED engine's languages and the admin's lock.
    languageRule: servedLanguageRule({
      primary: persona.language || "fr",
      spoken: effectiveSpokenLanguages(agent.personaConfig),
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
    features: outboundCallFeatures(capabilities),
    // T4: account id + transfer number, only when a tool is active (off = today).
    ...outboundToolFields(capabilities, agent.userId, toolInputs.account.transferNumber),
    updatedAt: new Date().toISOString(),
  });
}
