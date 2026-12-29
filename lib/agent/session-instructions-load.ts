// Loads the inputs of the session-instructions builders from the DB, with
// the SAME getters as the call routes — SERVER-ONLY. Used by the prompt
// preview, so it shows exactly what the call gets (proven by the PR's
// route-vs-preview snapshot).

import { eq } from "drizzle-orm";

import { effectiveGreeting } from "@/lib/ai-disclosure";
import { spokenCompanyName } from "@/lib/spoken-company-name";
import type { InboundInstructionsInput, OutboundInstructionsInput } from "@/lib/agent/session-instructions";
import { buildCampaignGreeting, substituteVars } from "@/lib/campaigns/prompt";
import { db } from "@/lib/db";
import { outboundAgents, users } from "@/lib/db/schema";
import { knowledgeFromOutbound } from "@/lib/knowledge/adapters";
import { outboundKnowledgeText } from "@/lib/knowledge/outbound-sheet";
import { accountSheetForOutbound } from "@/lib/knowledge/outbound-sheet-load";
import { outboundKnowledgeParts } from "@/lib/knowledge/render";
import { servedLanguageRule } from "@/lib/agent/call-language-rule";
import { accountCallLanguageRule } from "@/lib/agent/inbound-served-engine";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { effectiveSpokenLanguages } from "@/lib/persona/languages";
import { outboundModel } from "@/lib/voice/serve";
import { outboundDisclosureFor } from "@/lib/agent/outbound-disclosure-load";
import { outboundGreetingWithDisclosure } from "@/lib/persona/outbound-disclosure";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { PLANS, type PlanKey } from "@/lib/plans";
import {
  getCampaignGoalFramings,
  getCapabilitiesDirectiveByPlan,
  getConfigBlocksDirectiveByPlan,
  getGlobalInstructionsByPlan,
  getHangupDirectiveByPlan,
  getPromptBlockOrderByPlan,
  getSpokenPhoneDirectiveByPlan,
  getSpokenTimeDirectiveByPlan,
} from "@/lib/settings";
import type { ResolvedTenant } from "@/lib/tenant";
import { getTileToggles } from "@/lib/tile-toggles";

/** Inbound: same plan key, directives, features and capabilities as /api/agent/config. */
export async function loadInboundInstructionsInput(
  tenant: ResolvedTenant,
): Promise<{ input: InboundInstructionsInput; greeting: string }> {
  const [globalByPlan, planMatrix, spokenTimeByPlan, spokenPhoneByPlan, hangupByPlan, configBlocksByPlan, blockOrderByPlan, capabilitiesByPlan, tileToggles] =
    await Promise.all([
      getGlobalInstructionsByPlan(),
      getPlanFeatureMatrix(),
      getSpokenTimeDirectiveByPlan(),
      getSpokenPhoneDirectiveByPlan(),
      getHangupDirectiveByPlan(),
      getConfigBlocksDirectiveByPlan(),
      getPromptBlockOrderByPlan(),
      getCapabilitiesDirectiveByPlan(),
      getTileToggles(tenant.user.id),
    ]);
  const planKey: PlanKey =
    tenant.user.subscriptionPlan && PLANS.some((p) => p.key === tenant.user.subscriptionPlan)
      ? (tenant.user.subscriptionPlan as PlanKey)
      : PLANS[0].key;
  const planFeatures = featuresForPlan(planMatrix, tenant.user.subscriptionPlan);
  // Voice v2: the language rule of the account's own reception call, from
  // the engine that call is SERVED (the engine override, the language
  // guard's fallback, GPT-Live), by the call path's own resolver
  // (lib/agent/inbound-served-engine.ts): the preview never names other
  // languages than the call. The preview is not a call: no admin alert
  // (an ignored override / a fallback is alerted by the calls).
  const { primary, spoken, rule } = await accountCallLanguageRule(tenant.user.id, tenant.config);
  return {
    input: {
      config: tenant.config,
      callLanguage: { primary, spoken, rule },
      planKey,
      directives: { globalByPlan, spokenTimeByPlan, spokenPhoneByPlan, hangupByPlan, configBlocksByPlan, blockOrderByPlan, capabilitiesByPlan },
      capabilities: {
        calendar: planFeatures.calendar && tileToggles.calendar,
        crm: planFeatures.crm && tileToggles.customers,
        orders: Boolean(planFeatures.crm) && tileToggles.orders,
      },
    },
    greeting: effectiveGreeting(tenant.config, (await spokenCompanyName(tenant.user, tenant.config.business)).name),
  };
}

/**
 * Outbound agent: what its TEST call gets (/api/agent/outbound-test-config:
 * "sales" preset, no contact). null if the agent isn't the account's,
 * or if its call would be refused.
 */
export async function loadOutboundTestInstructionsInput(
  agentId: string,
  accountId: string,
): Promise<{ input: OutboundInstructionsInput; greeting: string; knowledge: string; agentInstructions: string } | null> {
  const [row] = await db
    .select({ agent: outboundAgents, site: users.site })
    .from(outboundAgents)
    .innerJoin(users, eq(users.id, outboundAgents.userId))
    .where(eq(outboundAgents.id, agentId))
    .limit(1);
  if (!row || row.agent.userId !== accountId) return null;
  const { agent, site } = row;
  const agentKnowledge = outboundKnowledgeParts(knowledgeFromOutbound(agent));
  const accountSheet = await accountSheetForOutbound(agent.userId);
  const knowledge = outboundKnowledgeText(agentKnowledge.knowledge, accountSheet);
  const persona = {
    agentName: agent.agentName,
    voice: agent.voice,
    language: agent.language,
    instructions: agentKnowledge.instructions,
    greeting: agent.greeting,
    knowledge,
    successCriteria: "",
  };
  const baseGreeting = buildCampaignGreeting({ persona }, {});
  const disclosure = outboundDisclosureFor(site, agent.userId, agent);
  if (!disclosure) return null;
  return {
    input: {
      campaign: { goalPreset: "sales", objective: "", persona },
      contact: {},
      framings: await getCampaignGoalFramings(),
      primaryLanguage: persona.language || "fr",
      spokenLanguages: effectiveSpokenLanguages(agent.personaConfig),
      baseGreeting,
      disclosure,
      // Voice v2: sales calls run on OpenAI with the default voice profile (no lock).
      languageRule: servedLanguageRule({
        primary: persona.language || "fr",
        spoken: effectiveSpokenLanguages(agent.personaConfig),
        engine: "openai",
        model: outboundModel(),
        table: await getEngineLanguages(),
        lock: false,
      }),
    },
    greeting: outboundGreetingWithDisclosure(baseGreeting, disclosure, {
      language: persona.language || "fr",
      agentName: (persona.agentName || "Sarah").trim(),
    }),
    // As the agent receives them inside the instructions: trimmed, then the
    // test call's (empty) contact variables substituted.
    knowledge: substituteVars(knowledge.trim(), {}),
    agentInstructions: substituteVars(agentKnowledge.instructions.trim(), {}),
  };
}
