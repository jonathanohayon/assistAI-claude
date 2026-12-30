// Whether a call of the call-centres app opens as it should: the sentence
// first, its rules whole (./opening.ts). Pure. Read before each dial
// (./dial-check.ts), and again on the texts a call is about to be served
// (lib/agent/session-config/campaign.ts).

import { campaignCall, type CallContact, type CampaignCallInput } from "@/lib/agent/session-config/campaign-call";
import { outboundSessionInstructions } from "@/lib/agent/session-instructions";
import type { OutboundAgent } from "@/lib/db/schema";
import { isCallCentresAppAgent } from "@/lib/mission/store";

import type { AppMission } from "./agent-row";
import { openingRules, openingSentence } from "./opening";

/** The campaign has no agent of the app, or its agent's calls don't open with today's sentence and rules. */
export type AgentRefusal = "no_app_agent" | "agent_not_up_to_date";
/** "contact_text": the agent is right, but not once filled in with this contact. */
export type TextRefusal = AgentRefusal | "contact_text";
export interface CallTexts {
  greetingInstructions: string;
  instructions: string;
}

const NOBODY: CallContact = { contactName: "", phoneNumber: "", vars: {} };

/** The texts as the call gets them, but for the block of its engine's languages, which comes after them. */
export function textsFor(call: CampaignCallInput): CallTexts {
  const { greetingInstructions, instructionsInput } = campaignCall(call);
  return { greetingInstructions, instructions: outboundSessionInstructions(instructionsInput) };
}

export function opensRight(agent: OutboundAgent, texts: CallTexts): boolean {
  const sentence = openingSentence(agent.language, (agent.mission as AppMission).companyName);
  return sentence !== null && texts.greetingInstructions.startsWith(sentence) && texts.instructions.includes(openingRules(sentence));
}

/** null = right whoever is called. */
export function agentRefusal(call: Omit<CampaignCallInput, "contact">): AgentRefusal | null {
  const { agent, campaign } = call;
  if (!agent || agent.userId !== campaign.userId || !isCallCentresAppAgent(agent.mission)) return "no_app_agent";
  return opensRight(agent, textsFor({ ...call, contact: NOBODY })) ? null : "agent_not_up_to_date";
}
