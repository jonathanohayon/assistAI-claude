// What a campaign's call says and is told, for one contact. Pure.

import type { OutboundInstructionsInput } from "@/lib/agent/session-instructions";
import { outboundKnowledgeText } from "@/lib/knowledge/outbound-sheet";
import { knowledgeFromOutbound } from "@/lib/knowledge/adapters";
import type { CompanySheet } from "@/lib/knowledge/contract";
import { outboundKnowledgeParts } from "@/lib/knowledge/render";
import { effectiveOutboundDisclosure, outboundGreetingWithDisclosure } from "@/lib/persona/outbound-disclosure";
import { effectiveSpokenLanguages } from "@/lib/persona/languages";
import type { campaignContacts, campaigns, outboundAgents } from "@/lib/db/schema";
import { successRuleOf } from "@/lib/call-centres-api/success-rule";
import { buildCampaignGreeting } from "@/lib/campaigns/prompt";
import { campaignGoalFields, missionFromCampaign } from "@/lib/mission/adapters";

export type CallContact = Pick<typeof campaignContacts.$inferSelect, "contactName" | "phoneNumber" | "vars">;

export interface CampaignCallInput {
  campaign: typeof campaigns.$inferSelect;
  agent: typeof outboundAgents.$inferSelect | null;
  contact: CallContact;
  accountSheet: CompanySheet | null;
  framings: OutboundInstructionsInput["framings"];
}

export function campaignCall({ campaign, agent, contact, accountSheet, framings }: CampaignCallInput) {
  // Knowledge (brick S1): the agent's facts and instructions through the
  // Knowledge contract — identical text to before (route snapshots).
  const agentKnowledge = outboundKnowledgeParts(knowledgeFromOutbound(agent ?? null));
  // Mission (M1): the campaign's goal through the Mission contract —
  // identical instructions (route snapshots).
  const goal = campaignGoalFields(missionFromCampaign({ ...campaign, successCriteria: successRuleOf(campaign) }));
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
  const baseGreeting = buildCampaignGreeting({ persona }, {
    contactName: contact.contactName,
    phoneNumber: contact.phoneNumber,
    vars: contact.vars,
  });
  // Outbound AI disclosure (Persona P5), OFF unless enabled on the agent
  // (admins only for now). Off = today's greeting and instructions.
  const disclosure = effectiveOutboundDisclosure(agent?.personaConfig);
  const greetingInstructions = outboundGreetingWithDisclosure(baseGreeting, disclosure, {
    language: persona.language || "fr",
    agentName: (persona.agentName || "Sarah").trim(),
  });
  /** For outboundSessionInstructions; the call adds its engine's language rule. */
  const instructionsInput: OutboundInstructionsInput = {
    campaign: { goalPreset: goal.goalPreset, objective: goal.objective, persona },
    contact: { contactName: contact.contactName, phoneNumber: contact.phoneNumber, vars: contact.vars },
    framings,
    primaryLanguage: persona.language || "fr",
    spokenLanguages: effectiveSpokenLanguages(agent?.personaConfig),
    baseGreeting,
    disclosure,
  };
  return { persona, greetingInstructions, instructionsInput };
}
